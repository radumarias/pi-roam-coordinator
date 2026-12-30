// The store of which Coordinators have all work paused (`PauseStore`): a row each. A table of its own, beside the
// others.

import { eq, type FacetHost, method, nul, obj, type PiRoamPrincipal, queries, query } from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });

export const PauseStore = coordinatorPlugin.local("pause", {
	version: 1,
	params: {},
	members: {
		/** One row while a Coordinator's work is paused, else none. */
		pauses: queries(Of, { of: Of }),
		pause: method(Of, nul()),
		/** Its work goes on, or it is deleted. */
		clear: method(Of, nul()),
	},
});

const Paused = coordinatorPlugin.table("paused", {
	version: 1,
	columns: { coordinator: CoordinatorId },
	key: ["coordinator"],
});

/** Serves `PauseStore` on `host`. */
export function servePauseStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PauseStore, (_params, self) => {
		const paused = self.table(Paused);
		return {
			pauses: self.queries(
				paused,
				{ map: (row) => row },
				{
					// The key.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Paused).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			pause: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.put(paused, { coordinator });
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(paused, { coordinator });
					return null;
				}, ctx),
		};
	});
}
