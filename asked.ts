// How the questions agents asked people stand (`outcomeOf`), by their requests.

import type { Ctx, PiRoamPrincipal, RequestId } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";

/** How request `request` stands. */
export async function outcomeOf(request: string, ctx: Ctx<PiRoamPrincipal>) {
	// Cast: a request's id, as Roam wrote it into the history.
	return (await ctx.get(RequestOutcomeOf, { request: request as RequestId })).outcome.value;
}

/** Those of `requests` that still wait for a person. */
export async function openOf(requests: readonly string[], root: Ctx<PiRoamPrincipal>): Promise<readonly string[]> {
	const outcomes = await Promise.all(requests.map((request) => outcomeOf(request, root)));
	return requests.filter((_, at) => outcomes[at]!.kind === "open");
}
