// What the coordinator suggests instead of starting it (`suggest`), and what people make of it (`decide`): what they
// start goes through the queue like all else, so the limit and a pause hold for it.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SUGGESTED_MAX, type Suggest, type Suggested } from "./contract.ts";
import { workId } from "./queue-store.ts";
import { enqueue } from "./room.ts";
import type { SuggestStore } from "./suggest-store.ts";
import { type Acting, asCoordinator, inWorkspace, taskOf } from "./threads.ts";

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
			const tasks = threads.map(taskOf).map((task) => ({ id: workId(task.readOnly), ...task }));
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
 * Starts or dismisses suggestions: the coordinator's, on a person's word, and people's (see `inWorkspace`). Of several,
 * those that are gone are passed over: someone else decided on them.
 */
export function decide(
	acting: Suggesting,
	opened: WorkspaceId,
	{ ids, to }: { readonly ids: string[]; readonly to: "start" | "dismiss" },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const { suggestions, coordinator, turns, next } = acting;
	const act = async () => {
		// To its end, though whoever asked is gone: a thread that waits to start is suggested no more.
		const isAny = await acting.host().root(async (kept) => {
			if (to === "dismiss") return suggestions.remove({ coordinator, ids }, kept);
			const tasks = await suggestions.tasks({ coordinator, ids }, kept);
			for (const task of tasks) {
				await enqueue(acting, "", task, kept);
				await suggestions.remove({ coordinator, ids: [task.id] }, kept);
			}
			return tasks.length > 0;
		}, BACKGROUND_CONTEXT);
		if (!isAny) throw invalid("args", "coordinator: that was started or dismissed already");
		next.ring();
		return null;
	};
	// One after another, so none starts twice; not behind threads being made, which takes a while.
	return turns.in(`decide:${coordinator}`, () => inWorkspace(acting, opened, act, ctx));
}
