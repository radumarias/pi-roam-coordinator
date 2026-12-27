// What the coordinator does with its threads on the server, as the server: starting one, giving one more to do,
// stopping, looking and reading; and what is said of one, a line or that it is resolved. Threads are made by the
// plugin, never in a person's name, so a make gives nobody a role: who may use one is the workspace's.
//
// The limit is kept here, by counting before a thread is given work. What there is no room for waits in the queue, which
// gives it later (`queue.ts`).

import {
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	epochNow,
	forbidden,
	type Host,
	invalid,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type Static,
	sessionOf,
	sleep,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Bell } from "./bell.ts";
import type { QueuedWork, Started, ThreadLook, Told } from "./contract.ts";
import { MAKER } from "./maker.ts";
import { ThreadMessages } from "./own.ts";
import type { QueueStore, StoredQueued, Task } from "./queue-store.ts";
import { isHome, type Known, type Own, ownOf, placed, rowsOf, sessionsAt, standing } from "./standing.ts";
import { BEFORE_ALL, briefText, lineOf } from "./words.ts";
import { folderOf, mustPrepare, planned, type Working } from "./worktrees.ts";

/** What work that waits needs: where it is kept, and the bell of who gives it (`queue.ts`). */
export type Queueing = { readonly queue: Reference<typeof QueueStore>; readonly next: Bell };

/** What acting for a Coordinator needs: it, the server's host and who calls. */
export type Acting = Known &
	Working &
	Queueing & {
		readonly host: () => Pick<Host<PiRoamPrincipal>, "root">;
		readonly caller: Caller;
	};

/** How long a start at the limit waits for a thread that just ended to be shown as done, and how often it looks. */
const SETTLE_MS = 3_000;
const SETTLE_STEP_MS = 250;

/** Runs `act` as the server for the coordinator's own session, in its workspace; refused for any other caller. */
function asCoordinator<T>(
	acting: Acting,
	act: (own: Own, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		await isCoordinator(acting, own, root);
		return act(own, root);
	}, ctx);
}

/** The same, one after another with the Coordinator's other starts and messages: each counts what the last began. */
function inTurn<T>(
	acting: Acting,
	act: (own: Own, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return acting.turns.in(`give:${acting.coordinator}`, () => asCoordinator(acting, act, ctx));
}

/** Starts a thread (see `CoordinatorKind.start`), or has it wait where there is no room. */
export function start(
	acting: Acting,
	args: {
		readonly title: string;
		readonly brief: string;
		readonly words?: string;
		readonly model?: ModelChoice;
		readonly code?: boolean;
	},
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Static<typeof Started>> {
	return inTurn(
		acting,
		async (own, root) => {
			const { title, brief, words, model = null, code = true } = args;
			const task = { title, text: briefText(brief, words), line: lineOf(brief), model, code };
			if (!(await mayBegin(acting, own, undefined, root))) return waiting(acting, "", task, root);
			return begin(acting, own, task, `coordinator:start:${crypto.randomUUID()}`, undefined, root);
		},
		ctx,
	);
}

/**
 * Makes a thread for `task` and gives it that, named `requestId`; `made` records it as soon as it is there. The caller
 * saw to it that there is room.
 */
export async function begin(
	acting: Acting,
	own: Own,
	{ title, text, line, model, code }: Task,
	requestId: string,
	made: ((thread: SessionId, folder: string, root: Ctx<PiRoamPrincipal>) => Promise<unknown>) | undefined,
	root: Ctx<PiRoamPrincipal>,
): Promise<{ readonly thread: SessionId; readonly branch?: string }> {
	const { store, work, coordinator, bell } = acting;
	// Shared whatever the defaults say: everyone in the workspace sees what the coordinator starts.
	const plan = code ? await planned(acting, own, title, root) : undefined;
	const input = {
		shared: true,
		...(model === null ? {} : { model }),
		...(plan === undefined ? {} : { location: plan.location }),
	};
	const make = { workspace: own.place, name: title, input, by: MAKER };
	const { workspace } = await makeWorkspace(await root.get(Things, {}), SessionWorkspace, make, root);
	const thread = sessionOf(workspace);
	// It rests until its folder is ready: what it did up to now, being made, was not missed.
	const touchedAt = plan === undefined ? BEFORE_ALL : epochNow();
	// Whoever asked may be gone by now: a thread that is there is known, and one with a folder has its task.
	await acting.host().root(async (kept) => {
		await made?.(thread, plan?.id ?? "", kept);
		await store.setThread(
			{ coordinator, session: thread, started: true, givenAt: epochNow(), line, touchedAt },
			kept,
		);
		if (plan !== undefined) await work.begin({ id: plan.id, session: thread, text }, kept);
	}, BACKGROUND_CONTEXT);
	if (plan !== undefined) {
		bell.ring();
		return { thread, branch: plan.branch };
	}
	try {
		const control = await root.get(SessionControl, { session: thread });
		await stillHere(acting, thread, root);
		await send(own, control, text, requestId, false, root);
	} catch (error) {
		await store.setThread({ coordinator, session: thread, givenAt: NO_TIME }, root);
		const why = error instanceof Error ? error.message : String(error);
		throw invalid("args", `coordinator: thread ${thread} was made but did not take its brief (${why}): tell it.`);
	}
	return { thread };
}

/** Gives a thread more (see `CoordinatorKind.tell`); one that doesn't work now begins to, so it may have to wait. */
export function tell(
	acting: Acting,
	{ thread, message, steer }: { readonly thread: SessionId; readonly message: string; readonly steer?: boolean },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Static<typeof Told>> {
	return inTurn(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			const { queue, next } = acting;
			// It hears what waits for it first, and this with it.
			const [before] = (await queue.items.ofThread.page({ thread }, 1, root)).items;
			if (before !== undefined) {
				await queue.append({ id: before.id, text: message }, root);
				next.ring();
				const { items } = await queue.items.of.page({ coordinator: acting.coordinator }, QUEUE_MAX, root);
				return { queued: { id: before.id, before: items.findIndex(({ id }) => id === before.id) } };
			}
			if (!(await mayBegin(acting, own, thread, root))) {
				const task = { title: "", text: message, line: lineOf(message), model: null, code: false };
				return waiting(acting, thread, task, root);
			}
			await give(acting, own, thread, message, `coordinator:tell:${crypto.randomUUID()}`, steer === true, root);
			return {};
		},
		ctx,
	);
}

/** Has a thread hear `message`, named `requestId`, once its folder is ready. The caller saw to it that there is room. */
export async function give(
	acting: Acting,
	own: Own,
	thread: SessionId,
	message: string,
	requestId: string,
	steer: boolean,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { store, work, coordinator, bell } = acting;
	const folder = await folderOf(work, thread, root);
	if (folder !== undefined && mustPrepare(folder)) {
		const row = { resolved: false, line: lineOf(message), ...(await seenFrom(acting, own, thread, root)) };
		await store.setThread({ coordinator, session: thread, ...row }, root);
		await work.say({ id: folder.id, text: message, coordinator, place: own.place }, root);
		bell.ring();
		return;
	}
	const control = await root.get(SessionControl, { session: thread });
	// Again after both waits: neither may have left meanwhile.
	await stillHere(acting, thread, root);
	const row = { resolved: false, givenAt: epochNow(), line: lineOf(message) };
	await store.setThread(
		{ coordinator, session: thread, ...row, ...(await seenFrom(acting, own, thread, root)) },
		root,
	);
	await send(own, control, message, requestId, steer, root);
}

/** The most of the queue anyone is shown. */
export const QUEUE_MAX = 1_000;

/** Has `task` wait for room behind what waits already, for a new thread (`""`) or `thread`. */
async function waiting(
	{ queue, coordinator, next }: Acting,
	thread: SessionId | "",
	task: Task,
	root: Ctx<PiRoamPrincipal>,
): Promise<{ queued: { id: string; before: number } }> {
	const id = crypto.randomUUID().slice(0, 8);
	const before = await queue.add({ id, coordinator, thread, ...task, at: epochNow() }, root);
	next.ring();
	return { queued: { id, before } };
}

/** What waits as people and agents see it. */
export function shownQueue(items: readonly StoredQueued[], names: ReadonlyMap<string, string>): QueuedWork[] {
	return items.map(({ id, title, thread, why }) => ({ id, title: title || (names.get(thread) ?? ""), thread, why }));
}

/** Changes the queue's order, or takes work out: anyone's who marks threads, and among the agents the coordinator's. */
export function arrange(
	acting: Acting,
	{ id, to }: { readonly id: string; readonly to: "first" | "out" },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const { caller, queue, coordinator, next, turns } = acting;
	// Not while it is being given.
	return turns.in(`give:${coordinator}`, () =>
		acting.host().root(async (root) => {
			if (caller.kind === "agent") await isCoordinator(acting, await ownOf(acting, root), root);
			const [item] = (await queue.items.one.page({ id }, 1, root)).items;
			if (item?.coordinator !== coordinator)
				throw invalid("args", `coordinator: nothing with the id ${id} waits: it started, or was taken out`);
			await (to === "first" ? queue.first({ id }, root) : queue.remove({ id }, root));
			next.ring();
			return null;
		}, ctx),
	);
}

/**
 * From when on a thread is followed that gets its first work or mark: what it did before isn't the coordinator's, but
 * should anything after be missed, that is noticed. Nothing for one followed already.
 */
async function seenFrom(known: Known, own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>) {
	const row = (await rowsOf(known, [thread], root)).get(thread);
	if (row !== undefined && row.touchedAt !== NO_TIME) return {};
	const live = (await sessionsAt(own, root)).find(({ session }) => session === thread);
	return { touchedAt: live?.touchedAt ?? BEFORE_ALL };
}

/** Stops what a thread does now. */
export function stop(acting: Acting, thread: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<{ stopped: boolean }> {
	return asCoordinator(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			const folder = await folderOf(acting.work, thread, root);
			// Not begun: what it was to hear waits until it is told more.
			const called = folder !== undefined && (await acting.work.callOff({ id: folder.id }, root));
			if (called)
				await acting.store.setThread({ coordinator: acting.coordinator, session: thread, givenAt: NO_TIME }, root);
			// Not while it is being given.
			const waited = await acting.turns.in(`give:${acting.coordinator}`, () =>
				acting.queue.forget({ thread }, root),
			);
			const { stopped } = await (await root.get(SessionControl, { session: thread })).stop({}, root);
			acting.next.ring();
			return { stopped: stopped || called || waited };
		},
		ctx,
	);
}

/** A thread's newest answers. */
export function answers(
	acting: Acting,
	{ thread, entries }: { readonly thread: SessionId; readonly entries?: number },
	ctx: Ctx<PiRoamPrincipal>,
) {
	return asCoordinator(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			const control = await root.get(SessionControl, { session: thread });
			const answer = await control.answer(entries === undefined ? {} : { entries }, root);
			await stillHere(acting, thread, root);
			return answer;
		},
		ctx,
	);
}

/** What was said in a thread, or one message of it whole. */
export function read<T>(
	acting: Acting,
	thread: SessionId,
	act: (messages: Reference<typeof ThreadMessages>, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return asCoordinator(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			const words = await act(await root.get(ThreadMessages, { session: thread }), root);
			await stillHere(acting, thread, root);
			return words;
		},
		ctx,
	);
}

/** The threads as they stand, the last active first. */
export function look(
	acting: Acting,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ limit: number; working: number; threads: ThreadLook[]; queue: QueuedWork[] }> {
	return asCoordinator(
		acting,
		async (own, root) => {
			const { threads, rows, folders, working } = await standing(acting, own, root);
			const looks = threads
				.map(({ session, name, summary, touchedAt }): ThreadLook => {
					const row = rows.get(session);
					const folder = folders.get(session);
					const works = folder?.state === "preparing" ? "preparing" : "working";
					const calledOff = folder !== undefined && folder.texts.length > 0 && !folder.due;
					const rests = folder?.state === "failed" ? "failed" : calledOff ? "stopped" : stateOf(summary);
					return {
						thread: session,
						name,
						state: working.has(session) ? works : row?.asking === true ? "asking" : rests,
						line: row?.line ?? "",
						...(folder === undefined ? {} : { branch: folder.on }),
						resolved: row?.resolved ?? false,
						startedBy: row?.started === true ? "coordinator" : "person",
						lastActivityAt: touchedAt,
					};
				})
				.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
			const { items } = await acting.queue.items.of.page({ coordinator: acting.coordinator }, QUEUE_MAX, root);
			const names = new Map<string, string>(threads.map(({ session, name }) => [session, name]));
			// Of a thread someone made Private it hears nothing.
			const queue = shownQueue(
				items.filter(({ thread }) => thread === "" || names.has(thread)),
				names,
			);
			return { limit: own.limit, working: working.size, threads: looks, queue };
		},
		ctx,
	);
}

/** A session's run as the agents read it. */
function stateOf(summary: SessionSummary | null): ThreadLook["state"] {
	if (summary === null) return "idle";
	return summary.run === "busy" ? "working" : summary.run;
}

/** A thread's own line; refused for a session that is no thread of this Coordinator. */
export function note(acting: Acting, line: string, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { caller, store, coordinator } = acting;
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (caller.kind !== "agent" || caller.session === own.session)
			throw forbidden("coordinator: a thread notes where it stands");
		await threadAt(own, caller.session, root);
		return store.setThread({ coordinator, session: caller.session, line: lineOf(line) }, root);
	}, ctx);
}

/**
 * Marks a thread resolved, or opens it again: a person's to do, of any thread they see, and among the agents the
 * coordinator's alone (each thread's agents hold the same tick).
 */
export function resolve(
	acting: Acting,
	{ thread, resolved }: { readonly thread: SessionId; readonly resolved: boolean },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const { caller, coordinator, store } = acting;
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (caller.kind === "agent") {
			if (caller.session !== own.session)
				throw forbidden("coordinator: only the workspace's coordinator resolves threads");
			await threadAt(own, thread, root);
		} else if (thread === own.session || (await placed(thread, root))?.parent !== own.place) throw notThread(thread);
		const seen = await seenFrom(acting, own, thread, root);
		return store.setThread({ coordinator, session: thread, resolved, ...seen }, root);
	}, ctx);
}

/**
 * Whether a thread may be given work now: one at work goes on in its own place, any other needs room, and goes behind
 * what waits already.
 */
async function mayBegin(acting: Acting, own: Own, thread: SessionId | undefined, root: Ctx<PiRoamPrincipal>) {
	if (thread !== undefined && (await standing(acting, own, root)).working.has(thread)) return true;
	const { items } = await acting.queue.items.of.page({ coordinator: acting.coordinator }, QUEUE_MAX, root);
	// What can't start for another reason holds nobody up.
	return items.every(({ why }) => why !== "") && hasRoom(acting, own, root);
}

/**
 * Whether one more thread may work. At the limit it waits a moment first: a run's end is known here before its session
 * is shown as idle.
 */
async function hasRoom(known: Known, own: Own, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const until = epochNow() + SETTLE_MS;
	for (;;) {
		if ((await standing(known, own, root)).working.size < own.limit) return true;
		if (epochNow() >= until) return false;
		await sleep(SETTLE_STEP_MS, root);
	}
}

/** Refuses a session that is no thread of the Coordinator: elsewhere, archived, the coordinator's own, or Private. */
async function threadAt(own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const at = await placed(thread, root);
	if (thread === own.session || at === undefined || at.parent !== own.place) throw notThread(thread);
	// Its id was given to the coordinator while it was shared, so this says nothing it didn't know.
	if (at.private)
		throw forbidden(
			`coordinator: someone made thread ${thread} Private: you can't see or message it. Tell people so and ask how to ` +
				"go on; start no other thread on the same work by yourself.",
		);
}

/** Refuses once the coordinator's session or thread `thread` left: asked again when a wait, as for a worker, is over. */
async function stillHere(acting: Acting, thread: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const own = await ownOf(acting, root);
	await isCoordinator(acting, own, root);
	await threadAt(own, thread, root);
}

/** Refuses any caller but the coordinator, in its workspace. */
async function isCoordinator({ caller }: Acting, own: Own, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if (caller.kind !== "agent" || caller.session !== own.session || !(await isHome(own, root)))
		throw forbidden("coordinator: only the workspace's coordinator does this");
}

/** The refusal of a session that is no thread. */
function notThread(thread: SessionId) {
	return invalid("args", `coordinator: ${thread} is no thread of this workspace (look lists them)`);
}

/** Sends `text` to a thread, by its `control`, as the coordinator's agent. */
export async function send(
	own: Own,
	control: Reference<typeof SessionControl>,
	text: string,
	requestId: string,
	steer: boolean,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const author = { kind: "agent", session: own.session, name: "Coordinator" } as const;
	await control.send({ text, author, requestId, whenBusy: steer ? "steer" : "followUp" }, root);
}
