// The store of which Coordinators hear what sessions did before they became threads (`JoinedStore`): a row each, from
// when they were made, or from the first look of a version that tells it. A table of its own, beside the others.

import { bool, type FacetHost, method, nul, obj, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });

export const JoinedStore = coordinatorPlugin.local("joined", {
	version: 1,
	params: {},
	members: {
		/** From now on one hears it; `false` where it did already. */
		begin: method(Of, bool()),
		clear: method(Of, nul()),
	},
});

const Hearing = coordinatorPlugin.table("hears-of-before", {
	version: 1,
	columns: { coordinator: CoordinatorId },
	key: ["coordinator"],
});

/** Serves `JoinedStore` on `host`. */
export function serveJoinedStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(JoinedStore, (_params, self) => {
		const hearing = self.table(Hearing);
		return {
			begin: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(hearing, { coordinator })) !== undefined) return false;
					tx.put(hearing, { coordinator });
					return true;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(hearing, { coordinator });
					return null;
				}, ctx),
		};
	});
}
