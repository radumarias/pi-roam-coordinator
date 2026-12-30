// What the coordinator suggests instead of starting it (`suggest`), and what people make of it (`decide`): what they
// start goes through the queue like all else, so the limit and a pause hold for it.

import {
	type Ctx,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SUGGESTED_MAX, type Suggest, type Suggested } from "./contract.ts";
import { changing } from "./queue.ts";
import { enqueue } from "./room.ts";
import type { SuggestStore } from "./suggest-store.ts";
import { type Acting, asCoordinator, taskOf } from "./threads.ts";

type Suggesting = Acting & { readonly suggestions: Reference<typeof SuggestStore> };

/** Keeps `threads` as suggestions, for people to start or dismiss. */
export function suggest(
	acting: Suggesting,
	{ threads }: Static<typeof Suggest>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Static<typeof Suggested>> {
	const { suggestions, coordinator } = acting;
	return asCoordinator(
		acting,
		async (_own, root) => {
			const tasks = threads.map((brief) => ({ id: crypto.randomUUID().slice(0, 8), ...taskOf(brief) }));
			if (!(await suggestions.add({ coordinator, tasks }, root)))
				throw invalid(
					"args",
					`coordinator: at most ${SUGGESTED_MAX} suggestions wait at once: ask people which they want, or dismiss some.`,
				);
			return { suggested: tasks.map(({ id, title }) => ({ id, title })) };
		},
		ctx,
	);
}

/**
 * Starts or dismisses suggestions: the coordinator's, on a person's word, and anyone's who may mark threads in its
 * workspace (see `changing`). Of several, those that are gone are passed over: someone else decided on them.
 */
export function decide(
	acting: Suggesting,
	opened: WorkspaceId,
	{ ids, to }: { readonly ids: readonly string[]; readonly to: "start" | "dismiss" },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const { suggestions, coordinator, next } = acting;
	const refusal = forbidden("coordinator: what is suggested is started or dismissed in its workspace");
	const act = async (root: Ctx<PiRoamPrincipal>) => {
		const tasks = await suggestions.tasks({ coordinator, ids: [...ids] }, root);
		if (tasks.length === 0) throw invalid("args", "coordinator: that was started or dismissed already");
		for (const task of tasks) {
			if (to === "start") await enqueue(acting, "", task, root);
			await suggestions.remove({ coordinator, ids: [task.id] }, root);
		}
		if (to === "start") next.ring();
		return null;
	};
	return changing(acting, opened, refusal, act, ctx);
}
