// Pauses all work of a Coordinator and has it go on (`setPaused`). While it is paused there is room for nothing
// (`hasRoom` in `room.ts`), so whatever the coordinator gives, and what is news at a pull request, waits in the queue.
// The threads at work are stopped, and that they are to go on waits there before all else: who takes that out, or stops
// the thread, has it stay stopped. People still talk to the coordinator, and a thread they write in themselves answers.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { AtWork } from "./own.ts";
import { PauseStore } from "./pause-store.ts";
import { QueueStore } from "./queue-store.ts";
import { enqueue, giving, QUEUE_MAX, toHear } from "./room.ts";
import { isPaused, type Own, ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, calledOff } from "./threads.ts";
import { WorkStore } from "./work-store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** What a thread that the pause stopped hears once work goes on. */
const GO_ON =
	"All work here was paused, which stopped you and your subagents, and goes on now. See what is done already, then go " +
	"on where you were, unless people told you otherwise since.";

/** How often a thread is looked at, and stopped if need be, until it is found quiet twice, and how long between. */
const LOOKS_MAX = 40;
const LOOKS_MS = 250;

/** How long stopping one thread may take before it counts as one that couldn't be stopped. */
const STOP_MS = 60_000;

/** Pauses all work, or has it go on: a person's to say. Asked again, it stops what began since. */
export async function setPaused(asked: Acting, paused: boolean): Promise<null> {
	const { caller, coordinator, turns, next, bell } = asked;
	if (caller.kind !== "person") throw forbidden("coordinator: a person pauses work and has it go on");
	// To its end, though whoever asked is gone: what is stopped must be known to go on.
	return asked.host().root(async (root) => {
		// Of its own: the page's end with it.
		const store = await root.get(CoordinatorStore, {});
		const queue = await root.get(QueueStore, {});
		const acting = { ...asked, store, queue, work: await root.get(WorkStore, {}) };
		try {
			if (paused) await turns.in(`pause:${coordinator}`, () => pause(acting, root));
			// Not after a pause under way, which ends with this: one thread may be slow to stop.
			else await (await root.get(PauseStore, {})).clear({ coordinator }, root);
		} finally {
			next.ring();
			bell.ring();
		}
		return null;
	}, BACKGROUND_CONTEXT);
}

async function pause(acting: Acting, root: Root): Promise<void> {
	const { coordinator, queue } = acting;
	const pauses = await root.get(PauseStore, {});
	/** What each waits for that is told to go on, by thread. */
	const waits = new Map<SessionId, string>();
	// In turn with what is being given: that is at work by then, and nothing is given after.
	const { own, atWork, rows } = await giving(acting, async () => {
		await pauses.pause({ coordinator }, root);
		const own = await ownOf(acting, root);
		const { threads, working, rows } = await standing(acting, own, root);
		const atWork = threads.map(({ session }) => session).filter((session) => working.has(session));
		// Known before it is stopped: a restart between loses none. The last first, as each goes before the others.
		for (const thread of atWork.toReversed()) {
			// One that is resolved goes on with nothing, and one paused before is to hear it already.
			if (rows.get(thread)?.resolved === true || (await isToGoOn(acting, thread, root))) continue;
			const id = await enqueue(acting, thread, toHear(GO_ON), root);
			await queue.first({ id, coordinator }, root);
			waits.set(thread, id);
		}
		return { own, atWork, rows };
	});
	const stops = atWork.map(async (thread) => {
		const isStopped = await quieted(acting, own, thread, rows.get(thread)?.resolved === true, root);
		const id = waits.get(thread);
		if (isStopped || id === undefined) return;
		// It was done just then: only what it was told since still waits.
		await giving(acting, async () => {
			if ((await queue.text({ id }, root)) === GO_ON) await queue.remove({ id, coordinator }, root);
		});
	});
	const late = sleep(STOP_MS, root).then(() => {
		throw new Error("coordinator: it took too long to stop");
	});
	const ends = await Promise.allSettled(stops.map((stop) => Promise.race([stop, late])));
	late.catch(() => undefined);
	const failed = ends.filter((end) => end.status === "rejected");
	if (failed.length === 0 || !(await isPaused(coordinator, root))) return;
	for (const { reason } of failed) reportError("coordinator: stopping a thread to pause", reason, root);
	// One that left meanwhile is none of them.
	const { threads, working } = await standing(acting, own, root);
	const still = threads.filter(({ session }) => working.has(session)).map(({ name }) => name);
	if (still.length > 0) throw invalid("args", `coordinator: these could not be stopped: ${still.join(", ")}`);
}

/** Whether a thread is still to hear that it goes on: not once people took that out, stopped or resolved it. */
async function isToGoOn({ queue, coordinator }: Acting, thread: SessionId, root: Root): Promise<boolean> {
	const { items } = await queue.items.of.page({ coordinator }, QUEUE_MAX, root);
	const texts = items.filter((one) => one.thread === thread).map(({ id }) => queue.text({ id }, root));
	return (await Promise.all(texts)).some((text) => text.includes(GO_ON));
}

/**
 * Stops all a thread does, its subagents too, until it is quiet, as the end of one may wake another, or work goes on.
 * What agents told it that it didn't hear yet, which a stop drops, waits with its word to go on; what is resolved keeps
 * its brief as it is. `false` where it did nothing.
 */
async function quieted(acting: Acting, own: Own, thread: SessionId, resolved: boolean, root: Root): Promise<boolean> {
	let isStopped = !resolved && (await calledOff(acting, thread, root));
	const atWork = await root.get(AtWork, { session: thread });
	const control = await root.get(SessionControl, { session: thread });
	for (let looks = 0, quiet = 0; quiet < 2; looks += 1) {
		if (looks === LOOKS_MAX) throw new Error(`coordinator: thread ${thread} goes on after each stop`);
		if (looks > 0) await sleep(LOOKS_MS, root);
		const { conversations, unheard } = await atWork.now({ by: own.session }, root);
		quiet = conversations.length === 0 ? quiet + 1 : 0;
		if (quiet > 0) continue;
		if (!(await isPaused(acting.coordinator, root))) return isStopped;
		await giving(acting, async () => {
			if (unheard.length === 0 || !(await isToGoOn(acting, thread, root))) return;
			for (const text of unheard) await enqueue(acting, thread, toHear(text), root);
		});
		for (const conversation of conversations)
			isStopped = (await control.stop({ conversation }, root)).stopped || isStopped;
	}
	return isStopped;
}
