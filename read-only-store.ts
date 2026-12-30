// The store of which threads only read (`ReadOnlyStore`): a row each, by the session's id, or before there is one, by the
// id of what waits in the queue to become it. A table of its own, beside the others.

import {
	bool,
	eq,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	str,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = obj({ id: str() });

export const ReadOnlyStore = coordinatorPlugin.local("read-only", {
	version: 1,
	params: {},
	members: {
		/** A Coordinator's. */
		marks: queries(One, { of: Of }),
		has: method(One, bool()),
		set: method(obj({ coordinator: CoordinatorId, id: str(), readOnly: bool() }), nul()),
		forget: method(One, nul()),
		clear: method(Of, nul()),
	},
});

const ReadOnly = coordinatorPlugin.table("read-only", {
	version: 1,
	columns: { id: str(), coordinator: CoordinatorId },
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "id"] },
});

/** Serves `ReadOnlyStore` on `host`. */
export function serveReadOnlyStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ReadOnlyStore, (_params, self) => {
		const marks = self.table(ReadOnly);
		return {
			marks: self.queries(
				marks,
				{ map: ({ id }) => ({ id }) },
				{
					// Index `by_coordinator`.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(ReadOnly)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.id),
				},
			),
			has: async ({ id }, ctx) => (await marks.get({ id }, ctx)) !== undefined,
			set: ({ coordinator, id, readOnly }, ctx) =>
				self.tx(async (tx) => {
					if (readOnly) tx.put(marks, { id, coordinator });
					else tx.delete(marks, { id });
					return null;
				}, ctx),
			forget: ({ id }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(marks, { id });
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(marks, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
