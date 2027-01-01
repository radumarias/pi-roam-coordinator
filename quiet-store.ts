// The store of which reports need nothing of the coordinator (`QuietStore`): one row per report a thread marked so, until
// it is delivered. A table of its own, beside the reports.

import {
	bool,
	eq,
	type FacetHost,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

/** A report, by its thread's run. */
const One = { coordinator: CoordinatorId, session: SessionId, run: int() };
const OneReport = obj(One);

export const QuietStore = coordinatorPlugin.local("quiet", {
	version: 1,
	params: {},
	members: {
		/** Notes that a report needs nothing of the coordinator. */
		mark: method(OneReport, nul()),
		is: method(OneReport, bool()),
		/** Forgets it once it is delivered. */
		drop: method(OneReport, nul()),
		/** Forgets a deleted session's. */
		forget: method(obj({ session: SessionId }), nul()),
		clear: method(obj({ coordinator: CoordinatorId }), nul()),
	},
});

const Quiet = coordinatorPlugin.table("quiet-reports", {
	version: 1,
	columns: One,
	key: ["coordinator", "session", "run"],
	indexes: { by_session: ["session"] },
});

/** Serves `QuietStore` on `host`. */
export function serveQuietStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(QuietStore, (_params, self) => {
		const quiet = self.table(Quiet);
		return {
			mark: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(quiet, row);
					return null;
				}, ctx),
			is: async (key, ctx) => (await quiet.get(key, ctx)) !== undefined,
			drop: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(quiet, key);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(quiet, (row) => eq(row.session, session));
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(quiet, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
