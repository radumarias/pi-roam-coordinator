// A setup proposed for a workspace: a thread that only reads looks through what its threads work on (`explore`) and
// proposes a set-up command, instructions, schedules and first tasks (`propose`). Nothing of it counts before an Editor
// has seen it whole and accepts it, one by one (`settle`): what is in a repository may have been written by anyone.

import {
	type Ctx,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { AdviceStore } from "./advice-store.ts";
import type { Bell } from "./bell.ts";
import type { Advice, CoordinatorId, Proposal } from "./contract.ts";
import { messages } from "./messages.ts";
import { EXPLORE_TITLE, exploreText } from "./prompts.ts";
import { QueueStore } from "./queue-store.ts";
import { enqueue, giving, waiting } from "./room.ts";
import { ownZone, tidied } from "./schedule.ts";
import { nextOf, schedule } from "./schedules.ts";
import { type Own, ownOf, standing } from "./standing.ts";
import { type Acting, asPerson, taskOf, threadAt } from "./threads.ts";
import { setWork } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Has a thread look through the workspace's project as soon as there is room; refused while one is about to or at it. */
export function explore(acting: Acting, opened: WorkspaceId, ctx: Root): Promise<null> {
	const { coordinator, next } = acting;
	return giving(acting, () =>
		asPerson(
			acting,
			opened,
			"a person asks for a setup",
			async (own, root) => {
				const last = await lastAsked(coordinator, root);
				if (last !== undefined) {
					const found = await standing(acting, own, root);
					const waits = await waiting(acting, found, root);
					const thread = last.thread as SessionId;
					const isWaiting = waits.some((one) => one.id === last.work || (thread !== "" && one.thread === thread));
					// Paused, its word to go on waits; asking, it waits for a person's.
					if (isWaiting || found.working.has(thread) || found.rows.get(thread)?.asking === true)
						throw invalid("args", "coordinator: a thread is looking through it already", {
							message: messages.message("exploring"),
						});
				}
				await askToExplore(coordinator, root);
				next.ring();
			},
			ctx,
		),
	);
}

/** Puts the look through a Coordinator's project into its queue, where the limit and a pause hold for it. */
export async function askToExplore(coordinator: CoordinatorId, ctx: Root): Promise<void> {
	const queue = await ctx.get(QueueStore, {});
	const task = taskOf({ title: EXPLORE_TITLE, brief: exploreText(), readOnly: true });
	const work = await enqueue({ queue, coordinator }, "", task, ctx);
	await (await ctx.get(AdviceStore, {})).ask({ coordinator, work }, ctx);
}

/** What was asked for last, and by which thread it is done. */
async function lastAsked(coordinator: CoordinatorId, root: Root) {
	return (await (await root.get(AdviceStore, {})).asked.of.page({ coordinator }, 1, root)).items[0];
}

/** Keeps what the thread that was asked proposes, in place of what it did before. */
export function propose(
	acting: Acting,
	{ command, instructions, schedules = [], tasks = [] }: Proposal,
	ctx: Root,
): Promise<null> {
	const { host, caller, coordinator } = acting;
	return host().root(async (root) => {
		const last = await lastAsked(coordinator, root);
		if (caller.kind !== "agent" || last?.thread !== caller.session)
			throw forbidden("coordinator: only the thread asked for a setup proposes one");
		await threadAt(await ownOf(acting, root), caller.session, root);
		const none = { title: "", when: null, zone: "", readOnly: false };
		const advice: Omit<Advice, "id">[] = [
			...(command === undefined ? [] : [{ ...none, kind: "command" as const, text: command }]),
			...(instructions === undefined ? [] : [{ ...none, kind: "instructions" as const, text: instructions }]),
			...schedules.map(({ title, brief, when, zone = ownZone(), readOnly = false }) => {
				// Refused here, where the thread can still correct it.
				nextOf(when, zone);
				return { kind: "schedule" as const, title, text: brief, when: tidied(when), zone, readOnly };
			}),
			...tasks.map(({ title, brief, readOnly = false }) => ({
				...none,
				kind: "task" as const,
				title,
				text: brief,
				readOnly,
			})),
		];
		await (await root.get(AdviceStore, {})).put({ coordinator, advice }, root);
		return null;
	}, ctx);
}

/**
 * Accepts or dismisses what was proposed: a person's to do. An accepted task waits in the queue like all that is started.
 * Accepted instructions are written by the page then, as whoever accepts them: they are a thing of Pi's own.
 */
export function settle(
	acting: Acting & { readonly due: Bell },
	opened: WorkspaceId,
	{ id, to }: { readonly id: string; readonly to: "accept" | "dismiss" },
	ctx: Root,
): Promise<null> {
	const { coordinator, turns, next } = acting;
	const act = async (own: Own, root: Root) => {
		const store = await root.get(AdviceStore, {});
		const advice = await store.one({ coordinator, id }, root);
		if (advice === null)
			throw invalid("args", "coordinator: that was settled already", { message: messages.message("adviceGone") });
		const { kind, title, text, when, zone, readOnly } = advice;
		if (to === "accept" && kind === "command") await setWork(acting, own, { setup: text }, root);
		if (to === "accept" && when !== null)
			await schedule(acting, opened, { title, brief: text, when, zone, readOnly }, root);
		if (to === "accept" && kind === "task") {
			await enqueue(acting, "", taskOf({ title, brief: text, readOnly }), root);
			next.ring();
		}
		await store.drop({ coordinator, id }, root);
	};
	// One after another: two who accept it at once get it once.
	return turns.in(`advice:${coordinator}`, () =>
		asPerson(acting, opened, "a person settles what is proposed", act, ctx),
	);
}
