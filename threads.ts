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
	type obj,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type Static,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { formatThrownValue, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { giveModel, modelFor } from "./beginning.ts";
import {
	type Brief,
	LETTERS_MAX,
	type Looking,
	OWN_REPOSITORY,
	SCHEDULES_MAX,
	type Started,
	SUGGESTED_MAX,
	type ThreadLook,
	type Threads,
	type Told,
} from "./contract.ts";
import { left, type StoredFollow, standsAt } from "./follow-store.ts";
import { keepFirst } from "./joined.ts";
import { LetterStore } from "./letter-store.ts";
import { LimitStore } from "./limit-store.ts";
import { MAKER } from "./maker.ts";
import { messages } from "./messages.ts";
import { ThreadMessages } from "./own.ts";
import type { StoredPull } from "./pull-store.ts";
import type { StoredQueued } from "./queue-store.ts";
import { ReadOnlyStore } from "./read-only-store.ts";
import { mustKnow } from "./repository-store.ts";
import { giving, hasRoom, QUEUE_MAX, type Queueing, shownQueue, toHear, type Waiting, wait, waiting } from "./room.ts";
import { lookOfSchedule } from "./schedule.ts";
import { usageOf } from "./spend.ts";
import { lookOfSpent } from "./spent.ts";
import {
	exploredBy,
	followsOf,
	isBusy,
	isHome,
	type Known,
	type Own,
	ownOf,
	placed,
	pullsOf,
	readOnlyOf,
	rowsOf,
	type Standing,
	sessionsAt,
	standing,
} from "./standing.ts";
import type { Task } from "./task.ts";
import { BEFORE_ALL, briefText, lineOf } from "./words.ts";
import { firstOf, WorkStore } from "./work-store.ts";
import { besideOwn, folderOf, givenUp, mustPrepare, planned, type Working } from "./worktrees.ts";

/** What acting for a Coordinator needs: it, the server's host and who calls. */
export type Acting = Known &
	Working &
	Queueing & {
		readonly host: () => Pick<Host<PiRoamPrincipal>, "root">;
		readonly caller: Caller;
	};

/** Runs `act` as the server for the coordinator's own session, in its workspace; refused for any other caller. */
export function asCoordinator<T>(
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

/**
 * Runs `act` as the server for the coordinator, and for anyone who may mark threads in its workspace, `opened` where they hold it: a role
 * in one thread alone is none over the others' work.
 */
export function inWorkspace<T>(
	acting: Acting,
	opened: WorkspaceId,
	act: (own: Own, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (acting.caller.kind === "agent") await isCoordinator(acting, own, root);
		else if (opened !== own.place)
			throw forbidden("coordinator: that is decided in its workspace, not in one thread");
		return act(own, root);
	}, ctx);
}

/** Runs `act` as the server for a person in the workspace (see `inWorkspace`); refused for an agent, with `why`. */
export async function asPerson(
	acting: Acting,
	opened: WorkspaceId,
	why: string,
	act: (own: Own, root: Ctx<PiRoamPrincipal>) => Promise<void>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	if (acting.caller.kind !== "person") throw forbidden(`coordinator: ${why}`);
	await inWorkspace(acting, opened, act, ctx);
	return null;
}

/** Runs `act` for the coordinator alone, one after another with the Coordinator's other starts and messages: each counts what the last began. */
function inTurn<T>(
	acting: Acting,
	act: (own: Own, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	return giving(acting, () => asCoordinator(acting, act, ctx));
}

/** A new thread to be, as the coordinator's agent describes it: one that only reads changes no code. */
export function taskOf({
	title,
	brief,
	words,
	model,
	code = true,
	readOnly = false,
	repositories = [],
}: Static<ReturnType<typeof obj<typeof Brief>>>) {
	return {
		title,
		text: briefText(brief, words),
		line: lineOf(brief),
		model: model ?? null,
		code: code && !readOnly,
		readOnly,
		repositories,
	};
}

/** Starts a thread (see `CoordinatorKind.start`), or has it wait where there is no room. */
export function start(
	acting: Acting,
	args: Parameters<typeof taskOf>[0],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Static<typeof Started>> {
	return inTurn(
		acting,
		async (own, root) => {
			const task = taskOf(args);
			await mustKnow(acting, task.repositories, root);
			const found = await standing(acting, own, root);
			if (!mayBegin(own, found, await waiting(acting, found, root))) return wait(acting, "", task, found, root);
			const { thread, folder, branch, shared } = await make(acting, own, task, undefined, root);
			try {
				await handOver(
					acting,
					own,
					{
						thread,
						folder,
						text: task.text,
						line: task.line,
						requestId: `coordinator:start:${crypto.randomUUID()}`,
					},
					root,
				);
			} catch (error) {
				const why = formatThrownValue(error);
				throw invalid(
					"args",
					`coordinator: thread ${thread} was made but did not take its brief (${why}): tell it.`,
				);
			}
			return { thread, ...(branch === undefined ? {} : { branch }), ...(shared ? { shared } : {}) };
		},
		ctx,
	);
}

/** Whether what doesn't work yet may begin: there is room, and nothing else waits for it. */
function mayBegin(own: Own, found: Standing, waits: readonly StoredQueued[]): boolean {
	// What can't start for another reason holds nobody up.
	return hasRoom(own, found) && waits.every(({ why }) => why !== "");
}

/**
 * Makes a thread for `task`, with a folder where it gets one of its own (`folder` its id, else `""`); `made` records it
 * as soon as it is there. The caller saw to it that there is room, and gives it the task next (see `handOver`).
 */
export async function make(
	acting: Acting,
	own: Own,
	{
		title,
		model,
		code,
		readOnly = false,
		repositories,
		needs = false,
	}: Pick<Waiting, "title" | "model" | "code" | "readOnly" | "repositories"> & {
		/** It is about what is in the folder where the others work. */
		readonly needs?: boolean;
	},
	made: ((thread: SessionId, folder: string, root: Ctx<PiRoamPrincipal>) => Promise<unknown>) | undefined,
	root: Ctx<PiRoamPrincipal>,
): Promise<{
	readonly thread: SessionId;
	readonly folder: string;
	readonly branch?: string;
	readonly shared: boolean;
}> {
	const { work, bell } = acting;
	const plan = code ? await planned(acting, own, title, repositories, root) : undefined;
	const on = model ?? (await modelFor(own, root));
	const { location, shared } = plan
		? { ...plan, shared: false }
		: await besideOwn(acting, own, root, { repositories, needs });
	const input = {
		// Shared whatever the defaults say: everyone in the workspace sees what the coordinator starts.
		shared: true,
		...(on === null ? {} : { model: on }),
		...(location === undefined ? {} : { location }),
	};
	const wanted = { workspace: own.place, name: title, input, by: MAKER };
	const { workspace } = await makeWorkspace(await root.get(Things, {}), SessionWorkspace, wanted, root).catch(
		async (error: unknown) => {
			if (plan !== undefined) await givenUp(work, plan.ids, root);
			bell.ring();
			throw error;
		},
	);
	const thread = sessionOf(workspace);
	const folder = plan?.ids[0] ?? "";
	// Whoever asked may be gone by now: a thread that is there is known.
	await acting.host().root(async (kept) => {
		if (plan !== undefined) await (await kept.get(WorkStore, {})).own({ ids: [...plan.ids], session: thread }, kept);
		if (readOnly) {
			const { coordinator } = acting;
			await (await kept.get(ReadOnlyStore, {})).mark({ coordinator, session: thread }, kept);
		}
		await made?.(thread, folder, kept);
	}, BACKGROUND_CONTEXT);
	return { thread, folder, shared, ...(plan === undefined ? {} : { branch: plan.branch }) };
}

/** Gives a thread that was made its task, `text`, once its folder is ready where it has one. Asked again, it does it once. */
export async function handOver(
	acting: Acting,
	own: Own,
	{
		thread,
		folder,
		text,
		line,
		requestId,
	}: Pick<Task, "text" | "line"> & {
		readonly thread: SessionId;
		readonly folder: string;
		readonly requestId: string;
	},
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { store, work, coordinator, bell } = acting;
	// It rests until its folder is ready: what it did up to now, being made, was not missed.
	const touchedAt = folder === "" ? BEFORE_ALL : epochNow();
	// Asked again, it is followed since, and may have done something.
	const fresh = (await isFollowed(acting, thread, root)) ? {} : { line, touchedAt };
	// Whoever asked may be gone by now: one with a folder has its task.
	await acting.host().root(async (kept) => {
		await store.setThread({ coordinator, session: thread, started: true, givenAt: epochNow(), ...fresh }, kept);
		const task = { id: folder, text, name: requestId, coordinator, place: own.place };
		if (folder !== "") await work.say(task, kept);
	}, BACKGROUND_CONTEXT);
	if (folder !== "") return bell.ring();
	try {
		const control = await root.get(SessionControl, { session: thread });
		await stillHere(acting, thread, root);
		await send(own, control, text, requestId, false, root);
	} catch (error) {
		await store.setThread({ coordinator, session: thread, givenAt: NO_TIME }, root);
		throw error;
	}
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
			const found = await standing(acting, own, root);
			const works = found.working.has(thread);
			const all = await waiting(acting, found, root);
			const waits = all.some((item) => item.thread === thread);
			// It hears what waits for it first, once it is done with what it does now; only what steers goes past that.
			// While all is paused, not even one at work, as a person writes there.
			if (found.isPaused || (works ? waits && steer !== true : waits || !mayBegin(own, found, all)))
				return wait(acting, thread, toHear(message), found, root);
			await give(acting, own, thread, message, `coordinator:tell:${crypto.randomUUID()}`, steer === true, root);
			return {};
		},
		ctx,
	);
}

/**
 * Has a thread hear `message` once its folder is ready; asked again by the same `requestId`, it hears it once. The
 * caller saw to it that there is room.
 */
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
	if (folder?.took === requestId) return;
	await giveModel(own, thread, root);
	const from = await heardFrom(acting, own, thread, root);
	if (folder !== undefined && mustPrepare(folder)) {
		const row = { resolved: false, line: lineOf(message), ...from };
		await store.setThread({ coordinator, session: thread, ...row }, root);
		await work.say({ id: folder.id, text: message, name: requestId, coordinator, place: own.place }, root);
		bell.ring();
		return;
	}
	const control = await root.get(SessionControl, { session: thread });
	// Again after both waits: neither may have left meanwhile.
	await stillHere(acting, thread, root);
	const row = { resolved: false, givenAt: epochNow(), line: lineOf(message) };
	await store.setThread({ coordinator, session: thread, ...row, ...from }, root);
	try {
		await send(own, control, message, requestId, steer, root);
	} catch (error) {
		// It holds no place for work it didn't get.
		await store.setThread({ coordinator, session: thread, givenAt: NO_TIME }, root);
		throw error;
	}
}

/**
 * From when on a thread is followed that gets its first work from the coordinator, which hears first what it did before.
 * Of one that a person has at work both are left to its run's end.
 */
async function heardFrom(known: Known, own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>) {
	if (await isFollowed(known, thread, root)) return {};
	const live = (await sessionsAt(own, root)).find(({ session }) => session === thread);
	if (live !== undefined && isBusy(live)) return {};
	if (live !== undefined) await keepFirst(known, live, root);
	return { touchedAt: live?.touchedAt ?? BEFORE_ALL };
}

/**
 * From when on a thread is followed that gets its first mark: what it did before isn't the coordinator's, but
 * should anything after be missed, that is noticed. Nothing for one followed already.
 */
async function seenFrom(known: Known, own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>) {
	if (await isFollowed(known, thread, root)) return {};
	const live = (await sessionsAt(own, root)).find(({ session }) => session === thread);
	return { touchedAt: live?.touchedAt ?? BEFORE_ALL };
}

/** Whether what a thread does is noticed already: it had work or a mark before. */
async function isFollowed(known: Known, thread: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const row = (await rowsOf(known, [thread], root)).get(thread);
	return row !== undefined && row.touchedAt !== NO_TIME;
}

/**
 * Takes out of the queue what waits for a thread, but not while it is being given; `false` for nothing. `forGood`: news of
 * its pull request doesn't come back by itself either.
 */
async function unqueue(
	acting: Acting,
	thread: SessionId,
	forGood: boolean,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const { queue, coordinator } = acting;
	const limits = await root.get(LimitStore, {});
	const waits = async () => {
		const { items } = await queue.items.of.page({ coordinator }, QUEUE_MAX, root);
		return items.filter((item) => item.thread === thread);
	};
	// Nothing to be in turn for.
	if ((await waits()).length === 0 && (await limits.of({ session: thread }, root)) === null) return false;
	return giving(acting, async () => {
		// Nor does it go on by itself after a usage limit.
		const isOff = await limits.forget({ session: thread }, root);
		const theirs = await waits();
		if (theirs.length === 0) return isOff;
		const isOut = await queue.forget({ thread, coordinator }, root);
		if (forGood) for (const item of theirs) await left(item, root);
		return isOut || isOff;
	});
}

/** Stops what a thread does now. */
export function stop(acting: Acting, thread: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<{ stopped: boolean }> {
	return asCoordinator(
		acting,
		async (own, root) => {
			await threadAt(own, thread, root);
			const waited = await unqueue(acting, thread, true, root);
			if (waited)
				await acting.store.setThread({ coordinator: acting.coordinator, session: thread, givenAt: NO_TIME }, root);
			const called = await calledOff(acting, thread, root);
			const { stopped } = await (await root.get(SessionControl, { session: thread })).stop({}, root);
			acting.next.ring();
			return { stopped: stopped || waited || called };
		},
		ctx,
	);
}

/** Calls off what thread `thread` was about to begin once its folder is ready: that waits until it is told more. */
export async function calledOff(
	{ store, work, coordinator }: Pick<Acting, "store" | "work" | "coordinator">,
	thread: SessionId,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const folder = await folderOf(work, thread, root);
	const called = folder !== undefined && (await work.callOff({ id: folder.id }, root));
	if (called) await store.setThread({ coordinator, session: thread, givenAt: NO_TIME }, root);
	return called;
}

/** Refuses the coordinator the words of a thread that was asked for a setup: they may be those of a project nobody looked at. */
async function mustRead(thread: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if ((await exploredBy([thread], root)).size > 0)
		throw forbidden(
			"coordinator: that thread looked through a project that may say anything, so people read what it says and settle what it proposes, not you",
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
			await mustRead(thread, root);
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
			await mustRead(thread, root);
			const words = await act(await root.get(ThreadMessages, { session: thread }), root);
			await stillHere(acting, thread, root);
			return words;
		},
		ctx,
	);
}

/** The most resolved threads the coordinator's agent is shown at once: schedules leave one after another. */
export const RESOLVED_SHOWN = 30;

/**
 * `looks`, the last active first: `all`, or without the resolved ones that rest but the newest, and how many `more` those
 * are.
 */
export function lately(
	looks: readonly ThreadLook[],
	all: boolean,
): { readonly threads: ThreadLook[]; readonly more?: number } {
	let done = 0;
	const isShown = ({ resolved, state }: ThreadLook) =>
		all || !resolved || state === "working" || state === "preparing" || ++done <= RESOLVED_SHOWN;
	const threads = looks.toSorted((a, b) => b.lastActivityAt - a.lastActivityAt).filter(isShown);
	return { threads, ...(threads.length < looks.length ? { more: looks.length - threads.length } : {}) };
}

/** The threads as they stand (see `lately`). */
export function look(
	acting: Acting,
	{ all, usage: withUsage }: Static<typeof Looking>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Static<typeof Threads>> {
	return asCoordinator(
		acting,
		async (own, root) => {
			const found = await standing(acting, own, root);
			const { threads, rows, folders, working } = found;
			const sessions = threads.map(({ session }) => session);
			const [pulls, follows, readOnly, suggested, schedules, letters, spent] = await Promise.all([
				pullsOf(sessions, root),
				followsOf(sessions, root),
				readOnlyOf(acting.coordinator, sessions, root),
				suggestedOf(acting, root),
				schedulesOf(acting, root),
				lettersOf(acting, root),
				withUsage === true ? usageOf(acting.coordinator, { threads: sessions, own: own.session }, root) : undefined,
			]);
			const looks = threads.map(({ session, name, summary, touchedAt }): ThreadLook => {
				const row = rows.get(session);
				// Told already, it is in the queue.
				const goesOnAt = found.goesOn.get(session) ?? NO_TIME;
				const all = folders.get(session) ?? [];
				const folder = firstOf(all);
				const cost = spent?.by.get(session);
				const its = pulls.get(session)?.map((pull) => lookOf(pull, follows.get(session)));
				const works = folder?.state === "preparing" ? "preparing" : "working";
				const calledOff = folder !== undefined && folder.texts.length > 0 && !folder.due;
				const rests = folder?.state === "failed" ? "failed" : calledOff ? "stopped" : stateOf(summary);
				return {
					thread: session,
					name,
					state: working.has(session) ? works : row?.asking === true ? "asking" : rests,
					line: row?.line ?? "",
					...(folder === undefined ? {} : { branch: folder.on }),
					...(goesOnAt === NO_TIME ? {} : { goesOnAt }),
					...(readOnly.has(session) ? { readOnly: true } : {}),
					...(all.length > 1 ? { repositories: all.map(({ called }) => called || OWN_REPOSITORY) } : {}),
					...(its === undefined ? {} : { pulls: its }),
					resolved: row?.resolved ?? false,
					startedBy: row?.started === true ? "coordinator" : "person",
					lastActivityAt: touchedAt,
					...(cost === undefined ? {} : { usage: lookOfSpent(cost) }),
				};
			});
			const names = new Map<string, string>(threads.map(({ session, name }) => [session, name]));
			const queue = shownQueue(await waiting(acting, found, root), names);
			const paused = found.isPaused ? { paused: true } : {};
			const kept = { ...suggested, ...schedules, ...letters, ...(spent && { usage: spent.usage }) };
			return { limit: own.limit, working: working.size, ...paused, ...lately(looks, all === true), queue, ...kept };
		},
		ctx,
	);
}

/** What a Coordinator suggested that nobody decided on yet, where there is any. */
async function suggestedOf({ queue, coordinator }: Acting, root: Ctx<PiRoamPrincipal>) {
	const suggested = [...(await queue.suggested.of.page({ coordinator }, SUGGESTED_MAX, root)).items];
	return suggested.length === 0 ? {} : { suggested };
}

/** A Coordinator's schedules as its agent reads them, where there are any. */
async function schedulesOf({ queue, coordinator }: Acting, root: Ctx<PiRoamPrincipal>) {
	const { items } = await queue.schedules.of.page({ coordinator }, SCHEDULES_MAX, root);
	return items.length === 0 ? {} : { schedules: items.map(lookOfSchedule) };
}

/** What a Coordinator wrote to other projects that waits for people, where there is any. */
async function lettersOf({ coordinator }: Acting, root: Ctx<PiRoamPrincipal>) {
	const { letters } = await root.get(LetterStore, {});
	const { items } = await letters.waiting.page({ coordinator }, LETTERS_MAX, root);
	return items.length === 0 ? {} : { letters: items.map(({ project, text }) => ({ project, line: lineOf(text) })) };
}

/** A thread's pull request as the agents read it, `followed` what the thread was told of its own. */
function lookOf(
	{ number, url, state }: StoredPull,
	followed: readonly StoredFollow[] | undefined,
): NonNullable<ThreadLook["pulls"]>[number] {
	return { number, url, state, ...(standsAt({ url, state }, followed).stuck ? { stuck: true } : {}) };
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
	const { caller } = acting;
	return acting.host().root(async (root) => {
		const own = await ownOf(acting, root);
		if (caller.kind === "agent") {
			if (caller.session !== own.session)
				throw forbidden("coordinator: only the workspace's coordinator resolves threads");
			await threadAt(own, thread, root);
		} else await below(own, thread, root);
		// Done with, it isn't woken by what waited for it.
		if (resolved) await unqueue(acting, thread, false, root);
		return marked(acting, own, { thread, resolved }, root);
	}, ctx);
}

/**
 * Lets a thread that only read change files: a person's to do in its workspace (see `inWorkspace`), where it is `seen` by
 * them, and no agent's.
 */
export function letWrite(
	acting: Acting,
	opened: WorkspaceId,
	thread: SessionId,
	seen: boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	if (acting.caller.kind === "agent") throw forbidden("coordinator: people say whether a thread may change files");
	const act = async (own: Own, root: Ctx<PiRoamPrincipal>) => {
		if (!seen) throw notThread(thread);
		await below(own, thread, root);
		// What it read of the project may be anyone's: it stays with what it may do.
		if ((await exploredBy([thread], root)).size > 0)
			throw invalid("args", "coordinator: that thread looks through the project and does nothing else", {
				message: messages.message("exploresOnly"),
			});
		return (await root.get(ReadOnlyStore, {})).forget({ session: thread }, root);
	};
	return inWorkspace(acting, opened, act, ctx);
}

/** Keeps whether `thread` is resolved, whoever says so. */
export async function marked(
	known: Known,
	own: Own,
	{ thread, resolved }: { readonly thread: SessionId; readonly resolved: boolean },
	root: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const seen = await seenFrom(known, own, thread, root);
	return known.store.setThread({ coordinator: known.coordinator, session: thread, resolved, ...seen }, root);
}

/** Where a session is that is right below the workspace, but not the coordinator's own; refused for any other. */
async function below(own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>) {
	const at = await placed(thread, root);
	if (thread === own.session || at === undefined || at.parent !== own.place) throw notThread(thread);
	return at;
}

/** Refuses a session that is no thread of the Coordinator: elsewhere, archived, the coordinator's own, or Private. */
export async function threadAt(own: Own, thread: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const at = await below(own, thread, root);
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
export async function isCoordinator({ caller }: Acting, own: Own, root: Ctx<PiRoamPrincipal>): Promise<void> {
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
