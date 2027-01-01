// How the questions agents asked people stand (`outcomeOf`), by their requests.

import type { Ctx, PiRoamPrincipal, RequestId } from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";

/** How request `request` stands. */
export async function outcomeOf(request: string, ctx: Ctx<PiRoamPrincipal>) {
	// Cast: a request's id, as Roam wrote it into the history.
	return (await ctx.get(RequestOutcomeOf, { request: request as RequestId })).outcome.value;
}

/** Those of `asked` that still wait for a person. */
export async function openOf<T extends { readonly request: string }>(
	asked: readonly T[],
	root: Ctx<PiRoamPrincipal>,
): Promise<readonly T[]> {
	const outcomes = await Promise.all(asked.map(({ request }) => outcomeOf(request, root)));
	return asked.filter((_, at) => outcomes[at]!.kind === "open");
}
