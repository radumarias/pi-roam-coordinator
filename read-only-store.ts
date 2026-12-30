// The store of which threads only read (`ReadOnlyStore`): a row each. A table of its own, beside the others.

import {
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
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = obj({ session: SessionId });

export const ReadOnlyStore = coordinatorPlugin.local("read-only", {
	version: 1,
	params: {},
	members: {
		marks: queries(One, {
			/** A Coordinator's. */
			of: Of,
			/** Those among some threads. */
			ofSessions: obj({ sessions: arr(str()) }),
		}),
		mark: method(obj({ coordinator: CoordinatorId, session: SessionId }), nul()),
		/** It may change files, or is deleted. */
		forget: method(One, nul()),
		clear: method(Of, nul()),
	},
});

const ReadOnly = coordinatorPlugin.table("read-only", {
	version: 1,
	columns: { session: SessionId, coordinator: CoordinatorId },
	key: ["session"],
	indexes: { by_coordinator: ["coordinator", "session"] },
});

/** Serves `ReadOnlyStore` on `host`. */
export function serveReadOnlyStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ReadOnlyStore, (_params, self) => {
		const marks = self.table(ReadOnly);
		return {
			marks: self.queries(
				marks,
				{ map: ({ session }) => ({ session }) },
				{
					// Index `by_coordinator`.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(ReadOnly)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.session),
					// The key. Cast: ids compared as the text they are.
					ofSessions: ({ sessions }: { sessions: string[] }) =>
						query(ReadOnly).where((row) => inArray(row.session, sessions as SessionId[])),
				},
			),
			mark: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(marks, row);
					return null;
				}, ctx),
			forget: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(marks, key);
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
