// The store of what the sessions of coordinated workspaces spent on models (`SpendStore`, `spent.ts`): the last total of
// each, as Pi Roam works it out only while a session's worker runs. A table of its own, beside the others.

import {
	eq,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { SPENT, sumOf } from "./spent.ts";

const Of = { coordinator: CoordinatorId };

/** What a session spent in all; `session` is `""` for those that were deleted, together. */
const Row = obj({ session: str(), ...SPENT });

export const SpendStore = coordinatorPlugin.local("spend", {
	version: 1,
	params: {},
	members: {
		/** What each session of a Coordinator spent, the costliest first. */
		spend: queries(Row, { of: obj(Of) }),
		/** A session's total now, which counts for the Coordinator it is at. */
		set: method(obj({ ...Of, session: SessionId, ...SPENT }), nul()),
		/** Has a deleted session's count among those of the others that are. */
		forget: method(obj({ session: SessionId }), nul()),
		clear: method(obj(Of), nul()),
	},
});

const Spend = coordinatorPlugin.table("project-spend", {
	version: 1,
	columns: { ...Of, session: str(), ...SPENT },
	key: ["coordinator", "session"],
	indexes: { by_session: ["session"], by_cost: ["coordinator", "cost", "session"] },
});

/** Serves `SpendStore` on `host`. */
export function serveSpendStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SpendStore, (_params, self) => {
		const spend = self.table(Spend);
		/** Index `by_session`: a session is at one Coordinator. */
		const ofSession = (session: string) => query(Spend).where((row) => eq(row.session, session));
		const of = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Spend)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.cost, "desc")
				.orderBy((row) => row.session, "desc");
		return {
			spend: self.queries(spend, { map: ({ coordinator: _, ...row }) => row }, { of }),
			set: (row, ctx) =>
				self.tx(async (tx) => {
					for (const { coordinator, session } of (await tx.page(spend, ofSession(row.session), 10)).items)
						if (coordinator !== row.coordinator) tx.delete(spend, { coordinator, session });
					tx.put(spend, row);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for (const row of (await tx.page(spend, ofSession(session), 10)).items) {
						const { coordinator } = row;
						const gone = await tx.get(spend, { coordinator, session: "" });
						tx.delete(spend, { coordinator, session });
						tx.put(spend, { coordinator, session: "", ...sumOf(gone === undefined ? [row] : [row, gone]) });
					}
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(spend, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
