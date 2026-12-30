// What the session spent so far, all its conversations together, archived subagents too, on its worker (`Spending`).

import { type FacetHost, method, obj, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { coordinatorPlugin } from "./plugin.ts";
import { SPENT, spentIn } from "./spent.ts";

export const Spending = coordinatorPlugin.local("spending", {
	version: 1,
	params: {},
	members: { now: method(obj({}), obj(SPENT)) },
});

/** Serves `Spending` on a session's worker `host`. */
export function serveSpending(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Spending, (_params, self) => {
		const harness = self.registry(SessionHarness);
		return {
			now: async (_args, ctx) => {
				const { durable } = (await until(harness, (value) => value !== undefined, ctx))!;
				return spentIn(await durable.usage(ctx));
			},
		};
	});
}
