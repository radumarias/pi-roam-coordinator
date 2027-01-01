// The store of which Coordinators have all work paused (`PauseStore`): a row each. A table of its own, beside the
// others.

import {
	arr,
	bool,
	eq,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });

export const PauseStore = coordinatorPlugin.local("pause", {
	version: 1,
	params: {},
	members: {
		/** One row while a Coordinator's work is paused, else none. */
		pauses: queries(Of, { of: Of }),
		/** It is paused; what is at work is still to be stopped, until `stopped` says it was. */
		pause: method(Of, nul()),
		stopped: method(Of, nul()),
		/** Those where that is still to be done. */
		stopping: method(obj({}), arr(CoordinatorId)),
		/** Its work goes on, or it is deleted. */
		clear: method(Of, nul()),
	},
});

const Paused = coordinatorPlugin.table("paused", {
	version: 1,
	columns: { coordinator: CoordinatorId, stopping: bool() },
	key: ["coordinator"],
});

/** Serves `PauseStore` on `host`. */
export function servePauseStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PauseStore, (_params, self) => {
		const paused = self.table(Paused);
		return {
			pauses: self.queries(
				paused,
				{ map: ({ coordinator }) => ({ coordinator }) },
				{
					// The key.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Paused).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			pause: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.put(paused, { coordinator, stopping: true });
					return null;
				}, ctx),
			stopped: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.update(paused, { coordinator }, { stopping: false });
					return null;
				}, ctx),
			stopping: (_args, ctx) =>
				self.tx(async (tx) => {
					const found: CoordinatorId[] = [];
					for await (const row of tx.rows(paused, query(Paused))) if (row.stopping) found.push(row.coordinator);
					return found;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(paused, { coordinator });
					return null;
				}, ctx),
		};
	});
}
