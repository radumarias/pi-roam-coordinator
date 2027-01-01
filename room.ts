// Whether there is room for more work, and what waits where there is none: said once for who gives work at once
// (`threads.ts`) and for the loop that gives what waited (`queue.ts`).

import type { Ctx, PiRoamPrincipal, Reference, SessionId, Static } from "@earendil-works/pi-roam/v1";
import type { Bell } from "./bell.ts";
import type { CoordinatorId, QueuedWork, Told } from "./contract.ts";
import { type QueueStore, type StoredQueued, workId } from "./queue-store.ts";
import type { Own, Standing } from "./standing.ts";
import type { Task } from "./task.ts";
import type { Turns } from "./turns.ts";
import { lineOf } from "./words.ts";

/** What work that waits needs: where it is kept, and the bell of who gives it (`queue.ts`). */
export type Queueing = { readonly queue: Reference<typeof QueueStore>; readonly next: Bell };

type Root = Ctx<PiRoamPrincipal>;
type Known = Queueing & { readonly coordinator: CoordinatorId; readonly turns: Turns };

/** The most of the queue anyone is shown. */
export const QUEUE_MAX = 1_000;

/** Runs `act` after whatever else a Coordinator gives: each counts what the last began. */
export function giving<T>(
	{ turns, coordinator }: Pick<Known, "turns" | "coordinator">,
	act: () => Promise<T>,
): Promise<T> {
	return turns.in(`give:${coordinator}`, act);
}

/** Whether another thread may work: none while all work is paused. */
export const hasRoom = (own: Own, { working, isPaused }: Standing) => !isPaused && working.size < own.limit;

/**
 * What waits, in its order. What is for a thread that is archived, Private or elsewhere waits for that to be back: it is
 * left out, as if it weren't there.
 */
export async function waiting(
	{ queue, coordinator }: Known,
	{ threads }: Standing,
	root: Root,
): Promise<StoredQueued[]> {
	const here = new Set<string>(threads.map(({ session }) => session));
	const { items } = await queue.items.of.page({ coordinator }, QUEUE_MAX, root);
	return items.filter(({ thread }) => thread === "" || here.has(thread));
}

/** The first of what waits that may go now and doesn't rest; none before what the same thread is to hear first. */
export function nextOf<T extends Pick<StoredQueued, "thread">>(
	items: readonly T[],
	{ mayGo, rests }: { readonly mayGo: (item: T) => boolean; readonly rests: (item: T) => boolean },
): T | undefined {
	const passed = new Set<string>();
	return items.find((item) => {
		if (item.thread !== "" && passed.has(item.thread)) return false;
		passed.add(item.thread);
		return mayGo(item) && !rests(item);
	});
}

/** What a thread is to hear, as work that waits. */
export const toHear = (text: string): Task => ({
	title: "",
	text,
	line: lineOf(text),
	model: null,
	code: false,
	repositories: [],
});

/** A new thread to be, `readOnly` where it is one that only reads, or what one is to hear. */
export type Waiting = Task & { readonly readOnly?: boolean };

/** Puts `task` in the queue, for a new thread (`""`) or with what waits for `thread`; gives its id there. */
export const enqueue = (
	{ queue, coordinator }: Pick<Known, "queue" | "coordinator">,
	thread: SessionId | "",
	{ readOnly, ...task }: Waiting,
	root: Root,
): Promise<string> => queue.add({ id: workId(readOnly), coordinator, thread, ...task }, root);

/** Has `thread` hear `text` before all else that waits, once there is room; gives its id there. */
export async function enqueueFirst(
	known: Pick<Known, "queue" | "coordinator">,
	thread: SessionId,
	text: string,
	root: Root,
): Promise<string> {
	const id = await enqueue(known, thread, toHear(text), root);
	await known.queue.first({ id, coordinator: known.coordinator }, root);
	return id;
}

/** What still waits for `thread` that has `text` in it: by itself, or with more. */
export async function waitsWith(
	{ queue, coordinator }: Pick<Known, "queue" | "coordinator">,
	thread: SessionId,
	text: string,
	root: Root,
): Promise<{ readonly id: string; readonly text: string } | undefined> {
	const { items } = await queue.items.of.page({ coordinator }, QUEUE_MAX, root);
	// One that was sent, as before a restart, isn't told again, unless that failed.
	const its = items.filter((item) => item.thread === thread && (!item.sent || item.why !== ""));
	const all = await Promise.all(its.map(async ({ id }) => ({ id, text: await queue.text({ id }, root) })));
	return all.find((one) => one.text.includes(text));
}

/** Has `task` wait for room behind what waits already, for a new thread (`""`) or with what waits for `thread`. */
export async function wait(
	known: Known,
	thread: SessionId | "",
	task: Waiting,
	found: Standing,
	root: Root,
): Promise<{ queued: NonNullable<Static<typeof Told>["queued"]> }> {
	const id = await enqueue(known, thread, task, root);
	known.next.ring();
	const before = (await waiting(known, found, root)).findIndex((item) => item.id === id);
	const paused = found.isPaused ? { paused: true } : {};
	return { queued: { id, before: before < 0 ? QUEUE_MAX : before, ...paused } };
}

/** What waits as someone sees it who sees the threads `names` names: nothing of any other thread. */
export function shownQueue(items: readonly StoredQueued[], names: ReadonlyMap<string, string>): QueuedWork[] {
	return items.flatMap(({ id, title, thread, why }) => {
		const name = title || names.get(thread);
		return thread === "" || names.has(thread) ? [{ id, title: name ?? "", thread, why }] : [];
	});
}
