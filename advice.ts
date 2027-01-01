// A setup proposed for a workspace: a thread that only reads looks through what its threads work on (`explore`) and
// proposes a set-up command, instructions, schedules and first tasks (`propose`). Nothing of it counts before an Editor
// has seen it whole and accepts it, one by one (`settle`): what is in a repository may have been written by anyone.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	forbidden,
	idOf,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { AdviceStore } from "./advice-store.ts";
import type { Bell } from "./bell.ts";
import type { Advice, CoordinatorId, Proposal } from "./contract.ts";
import { messages } from "./messages.ts";
import { storesOf } from "./pausing.ts";
import { EXPLORE_TITLE, exploreText } from "./prompts.ts";
import { exploreId, explores, QueueStore } from "./queue-store.ts";
import { enqueue, giving, waiting } from "./room.ts";
import { ownZone, tidied } from "./schedule.ts";
import { nextOf, schedule } from "./schedules.ts";
import { exploredBy, type Own, ownOf, standing } from "./standing.ts";
import { type Acting, asPerson, taskOf, threadAt } from "./threads.ts";
import { setWork } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The signs that have an emoji shown as one, or two as one; anywhere else nobody sees them. */
const SHOWN_AS_EMOJI =
	/(?<=\p{Extended_Pictographic})\ufe0f|(?<=\p{Extended_Pictographic}|\ufe0f)\u200d(?=\p{Extended_Pictographic})/gu;

/**
 * What someone who reads a text doesn't see, or not where it stands: characters that show nothing or only steer others,
 * and gaps of many lines or spaces.
 */
const UNSEEN = /[^\P{C}\n\t]|[\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|\n(?:[^\S\n]*\n){4}|[^\S\n]{100}/u;

/** Whether someone who reads `text` sees all of it. */
const isSeen = (text: string) => !UNSEEN.test(text.replaceAll(SHOWN_AS_EMOJI, ""));

/** Has a thread look through the workspace's project as soon as there is room; refused while one is about to or at it. */
export function explore(acting: Acting, opened: WorkspaceId, ctx: Root): Promise<null> {
	const { coordinator, next } = acting;
	return giving(acting, () =>
		asPerson(
			acting,
			opened,
			"a person asks for a setup",
			async (own, root) => {
				const found = await standing(acting, own, root);
				const waits = await waiting(acting, found, root);
				const sessions = found.threads.map(({ session }) => session);
				const asked = await exploredBy(sessions, root);
				// Paused, its word to go on waits.
				const isAtIt = (session: SessionId) =>
					found.working.has(session) || waits.some(({ thread }) => thread === session);
				if (
					waits.some(({ id, thread }) => thread === "" && explores(id)) ||
					sessions.some((session) => asked.has(session) && isAtIt(session))
				)
					throw invalid("args", "coordinator: a thread is looking through it already", {
						message: messages.message("exploring"),
					});
				await askToExplore(coordinator, root);
				next.ring();
			},
			ctx,
		),
	);
}

/** Puts the look through a Coordinator's project into its queue, where the limit and a pause hold for it. */
export async function askToExplore(coordinator: CoordinatorId, ctx: Root): Promise<void> {
	const { readOnly: _, ...task } = taskOf({ title: EXPLORE_TITLE, brief: exploreText(), readOnly: true });
	await (await ctx.get(QueueStore, {})).add({ id: exploreId(), coordinator, thread: "", ...task }, ctx);
}

/** Keeps what a thread that was asked proposes, in place of what was proposed before. */
export function propose(
	acting: Acting,
	{ command, instructions, schedules = [], tasks = [] }: Proposal,
	ctx: Root,
): Promise<null> {
	const { host, caller, coordinator } = acting;
	return host().root(async (root) => {
		const sessions = caller.kind === "agent" ? [caller.session] : [];
		const by = (await exploredBy(sessions, root)).values().next().value?.coordinator;
		if (caller.kind !== "agent" || by !== coordinator)
			throw forbidden("coordinator: only a thread asked for a setup proposes one");
		await threadAt(await ownOf(acting, root), caller.session, root);
		for (const { title = "", text } of [
			{ text: command ?? "" },
			{ text: instructions ?? "" },
			...[...schedules, ...tasks].map(({ title, brief }) => ({ title, text: brief })),
		])
			if (!isSeen(title) || !isSeen(text))
				throw invalid(
					"args",
					"coordinator: people can't see all of that: leave out characters that show nothing and long gaps",
				);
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
 * Accepted instructions are written as whoever accepts them (`ctx`): they are a thing of Pi's own.
 */
export function settle(
	acting: Acting & { readonly due: Bell },
	opened: WorkspaceId,
	{ id, to }: { readonly id: string; readonly to: "accept" | "dismiss" },
	ctx: Root,
): Promise<null> {
	const { coordinator, turns, next, host } = acting;
	const settled = async (held: typeof acting, own: Own, root: Root) => {
		const store = await root.get(AdviceStore, {});
		const advice = await store.one({ coordinator, id }, root);
		if (advice === null)
			throw invalid("args", "coordinator: that was settled already", { message: messages.message("adviceGone") });
		const { kind, title, text, when, zone, readOnly } = advice;
		if (to === "accept" && kind === "instructions") await instruct(own.place, text, ctx);
		if (to === "accept" && kind === "command") await setWork(held, own, { setup: text }, root);
		if (to === "accept" && when !== null)
			await schedule(held, opened, { title, brief: text, when, zone, readOnly }, root);
		if (to === "accept" && kind === "task") {
			await enqueue(held, "", taskOf({ title, brief: text, readOnly }), root);
			next.ring();
		}
		await store.drop({ coordinator, id }, root);
	};
	// One after another: two who accept it at once get it once. And to its end, though whoever accepts it is gone: it would
	// be done, and stand there still.
	return turns.in(`advice:${coordinator}`, () =>
		host().root(async (root) => {
			const held = { ...acting, ...(await storesOf(root)) };
			const act = (own: Own, root: Root) => settled(held, own, root);
			return asPerson(held, opened, "a person settles what is proposed", act, root);
		}, BACKGROUND_CONTEXT),
	);
}

/** Writes `text` under the instructions at `place`, or as its first, as the caller; refused where they may not. */
async function instruct(place: WorkspaceId, text: string, ctx: Root): Promise<void> {
	const notYours = () =>
		forbidden("coordinator: the instructions here aren't yours to change", {
			message: messages.message("adviceNotYours"),
		});
	const { list } = await ctx.get(ThingsList, { workspace: place, kind: InstructionsKind.name, from: "here" });
	const [row] = (await until(list, () => true, ctx)).rows;
	const thing = row && idOf(InstructionsKind, row);
	if (thing === undefined) {
		const at = withTicks(await ctx.get(Workspace, { workspace: place }), "make");
		if (at === undefined) throw notYours();
		await at.makeThing({ kind: InstructionsKind.name, name: "Instructions", input: { text } }, ctx);
		return;
	}
	const edit = withTicks(await ctx.get(InstructionsKind.contract, { workspace: place, thing }), "edit");
	if (edit === undefined) throw notYours();
	const before = (await until(edit.text, () => true, ctx)).trim();
	// Written before, but not settled then.
	const isThere = `\n\n${before}\n\n`.includes(`\n\n${text.trim()}\n\n`);
	if (!isThere) await edit.set({ text: before === "" ? text : `${before}\n\n${text}` }, ctx);
}
