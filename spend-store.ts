// The store of what the sessions of coordinated workspaces spent on models (`SpendStore`, `spent.ts`): the last total of
// each, as Pi Roam works it out only while a session's worker runs, and of each Coordinator what all did together, deleted
// ones too; one that moves takes its own along. Tables of their own, beside the others.

import {
	and,
	arr,
	eq,
	type FacetHost,
	inArray,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { NOTHING_SPENT, SPENT, type Spent, withSpent } from "./spent.ts";

const Of = { coordinator: CoordinatorId };

/** What a session spent in all. */
const Row = obj({ session: SessionId, ...SPENT });

export const SpendStore = coordinatorPlugin.local("spend", {
	version: 1,
	params: {},
	members: {
		/** What sessions spent. */
		spend: queries(Row, {
			/** Each of a Coordinator, the costliest first. */
			of: obj(Of),
			/** Those among some. */
			ofSessions: obj({ ...Of, sessions: arr(str()) }),
		}),
		/** One row: what all sessions of a Coordinator spent together, deleted ones too. */
		totals: queries(obj(SPENT), { of: obj(Of) }),
		/** A session's total now, which counts for the Coordinator it is at, and no longer for the one it was at. */
		set: method(obj({ ...Of, session: SessionId, ...SPENT }), nul()),
		/** Forgets a deleted session; what it spent stays in the total. */
		forget: method(obj({ session: SessionId }), nul()),
		clear: method(obj(Of), nul()),
	},
});

const Spend = coordinatorPlugin.table("project-spend", {
	version: 1,
	columns: { session: SessionId, ...Of, ...SPENT },
	key: ["session"],
	indexes: { by_cost: ["coordinator", "cost", "session"] },
});

const Total = coordinatorPlugin.table("project-spend-total", {
	version: 1,
	columns: { ...Of, ...SPENT },
	key: ["coordinator"],
});

/** Serves `SpendStore` on `host`. */
export function serveSpendStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SpendStore, (_params, self) => {
		const spend = self.table(Spend);
		const totals = self.table(Total);
		/** Puts `spent` to a Coordinator's total, or takes it off. */
		const count = async (tx: Tx, coordinator: CoordinatorId, spent: Spent, way: "on" | "off") => {
			const total = (await tx.get(totals, { coordinator })) ?? NOTHING_SPENT;
			tx.put(totals, { coordinator, ...withSpent(total, spent, way) });
		};
		return {
			spend: self.queries(
				spend,
				{ map: ({ coordinator: _, ...row }) => row },
				{
					// Index `by_cost`.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Spend)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.cost, "desc")
							.orderBy((row) => row.session, "desc"),
					// The key. Cast: ids compared as the text they are.
					ofSessions: ({ coordinator, sessions }: { coordinator: CoordinatorId; sessions: string[] }) =>
						query(Spend).where((row) =>
							and(inArray(row.session, sessions as SessionId[]), eq(row.coordinator, coordinator)),
						),
				},
			),
			totals: self.queries(
				totals,
				{ map: ({ coordinator: _, ...row }) => row },
				{
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Total).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			set: (row, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(spend, { session: row.session });
					if (before !== undefined) await count(tx, before.coordinator, before, "off");
					await count(tx, row.coordinator, row, "on");
					tx.put(spend, row);
					return null;
				}, ctx),
			forget: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(spend, key);
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(spend, (row) => eq(row.coordinator, coordinator));
					tx.delete(totals, { coordinator });
					return null;
				}, ctx),
		};
	});
}
