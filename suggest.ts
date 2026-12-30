// What the coordinator suggests instead of starting it (`suggest`), and what people make of it (`decide`): what they
// start waits in the queue like all else, so the limit and a pause hold for it.

import { type Ctx, invalid, type PiRoamPrincipal, type Static, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SUGGESTED_MAX, type Suggest, type Suggested } from "./contract.ts";
import { workId } from "./queue-store.ts";
import { type Acting, asCoordinator, inWorkspace, taskOf } from "./threads.ts";

/** Keeps `threads` as suggestions, for people to start or dismiss. */
export function suggest(
	acting: Acting,
	{ threads }: Static<typeof Suggest>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Static<typeof Suggested>> {
	return asCoordinator(
		acting,
		async (_own, root) => {
			const kept = await keepSuggested(acting, threads, "ask people which they want, or dismiss some", root);
			return { suggested: kept.map(({ id, title }) => ({ id, title })) };
		},
		ctx,
	);
}

/** Keeps `threads` as a Coordinator's suggestions; refused, with what to do (`instead`), where that would be too many. */
export async function keepSuggested(
	{ queue, coordinator }: Pick<Acting, "queue" | "coordinator">,
	threads: Static<typeof Suggest>["threads"],
	instead: string,
	root: Ctx<PiRoamPrincipal>,
) {
	const tasks = threads.map(taskOf).map((task) => ({ id: workId(task.readOnly), ...task }));
	if (!(await queue.suggest({ coordinator, tasks }, root)))
		throw invalid("args", `coordinator: at most ${SUGGESTED_MAX} suggestions wait at once: ${instead}.`);
	return tasks;
}

/**
 * Starts or dismisses suggestions: the coordinator's, on a person's word, and people's (see `inWorkspace`). Of several,
 * those that are gone are passed over: someone else decided on them.
 */
export function decide(
	acting: Acting,
	opened: WorkspaceId,
	{ ids, to }: { readonly ids: string[]; readonly to: "start" | "dismiss" },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const { queue, coordinator, next } = acting;
	const act = async (_own: unknown, root: Ctx<PiRoamPrincipal>) => {
		if (!(await queue.decide({ coordinator, ids, to }, root)))
			throw invalid("args", "coordinator: that was started or dismissed already");
		next.ring();
		return null;
	};
	return inWorkspace(acting, opened, act, ctx);
}
