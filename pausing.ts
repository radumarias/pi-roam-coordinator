// Pauses all work of a Coordinator and has it go on (`setPaused`). While it is paused there is room for nothing
// (`hasRoom` in `room.ts`), so whatever the coordinator gives, and what is news at a pull request, waits in the queue.
// The threads at work are stopped, and that they are to go on waits there before all else: who takes that out, or stops
// the thread, has it stay stopped. People still talk to the coordinator, and a thread they write in themselves answers.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	contribute,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { Bell } from "./bell.ts";
import { AtWork } from "./own.ts";
import { PauseStore } from "./pause-store.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore } from "./queue-store.ts";
import { enqueue, giving, QUEUE_MAX, toHear } from "./room.ts";
import { scoped } from "./scope.ts";
import { isBusy, isHome, isPaused, type Own, ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, calledOff } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { WorkStore } from "./work-store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** What a pause needs. */
type Pausing = Omit<Acting, "caller">;

/** What a thread that the pause stopped hears once work goes on. */
const GO_ON =
	"All work here was paused, which stopped you and your subagents, and goes on now. See what is done already, then go " +
	"on where you were, unless people told you otherwise since.";

/** How often a thread is looked at, and stopped if need be, until it is found quiet twice, and how long between. */
const LOOKS_MAX = 40;
const LOOKS_MS = 250;

/** How long stopping one thread may take before it counts as one that couldn't be stopped. */
const STOP_MS = 60_000;

/** The stores, held by `root`: a page's own end with it. */
export async function storesOf(root: Root) {
	const store = await root.get(CoordinatorStore, {});
	const queue = await root.get(QueueStore, {});
	return { store, queue, work: await root.get(WorkStore, {}) };
}

/**
 * Runs `act` as the server to its end, though whoever asked is gone: what is only half done would stay so. With stores
 * of its own, as those in `asked` end with who asked.
 */
export function toItsEnd<A extends Acting, T>(asked: A, act: (acting: A, root: Root) => Promise<T>): Promise<T> {
	return asked.host().root(async (root) => act({ ...asked, ...(await storesOf(root)) }, root), BACKGROUND_CONTEXT);
}

/** Pauses all work, or has it go on: a person's to say. Asked again, it stops what began since. */
export async function setPaused(asked: Acting, paused: boolean): Promise<null> {
	const { caller, coordinator, next, bell } = asked;
	if (caller.kind !== "person") throw forbidden("coordinator: a person pauses work and has it go on");
	// What is stopped must be known to go on.
	return toItsEnd(asked, async (acting, root) => {
		try {
			const pauses = await root.get(PauseStore, {});
			// Both at once, not after a pause under way: one thread may be slow to stop. What was asked last holds.
			if (paused) {
				await giving(acting, () => pauses.pause({ coordinator }, root));
				await stopAll(acting, root);
			} else if (await isHome(await ownOf(acting, root), root))
				await giving(acting, () => pauses.clear({ coordinator }, root));
			else
				throw invalid(
					"args",
					"coordinator: the coordinator's chat is archived or elsewhere, and nothing goes on without it: bring it " +
						"back first",
				);
		} finally {
			next.ring();
			bell.ring();
		}
		return null;
	});
}

/** Finishes, at the plugin's start, the pauses that had still to stop threads when the server ended. */
export function servePauses(
	host: FacetHost<PiRoamPrincipal>,
	{ turns, bell, next }: { readonly turns: Turns; readonly bell: Bell; readonly next: Bell },
): void {
	contribute(host, coordinatorPlugin.id("pauses"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.onLive((ctx) => {
			const finish = async (root: Root) => {
				const stores = await storesOf(root);
				const finished = async (coordinator: Pausing["coordinator"]) => {
					const known = { ...stores, coordinator, turns, bell, next, keep: () => connections.value };
					try {
						await stopAll({ ...known, host: () => runtime.value.host }, root);
					} catch (error) {
						root.abortSignal?.throwIfAborted();
						reportError("coordinator: finishing a pause", error, root);
					}
				};
				await Promise.all((await (await root.get(PauseStore, {})).stopping({}, root)).map(finished));
			};
			return scoped(runtime.value.host, finish, "finishing pauses", ctx);
		});
		return {};
	});
}

/** Stops what is under way in a Coordinator that is paused, one time after another; nothing once its work goes on. */
function stopAll(acting: Pausing, root: Root): Promise<void> {
	const { coordinator, queue, turns } = acting;
	return turns.in(`pause:${coordinator}`, async () => {
		const pauses = await root.get(PauseStore, {});
		/** What each waits for that is told to go on, by thread. */
		const waits = new Map<SessionId, string>();
		// In turn with what is being given: that is at work by then, and nothing is given after.
		const found = await giving(acting, async () => {
			if (!(await isPaused(coordinator, root))) return undefined;
			// Said again: one before this may have ended meanwhile.
			await pauses.pause({ coordinator }, root);
			const own = await ownOf(acting, root);
			const { threads, working, rows } = await standing(acting, own, root);
			// Resolved, it is at work only with a run: a person wrote in it. Else it was to begin nothing.
			const theirs = threads.filter(
				(one) => working.has(one.session) && (isBusy(one) || rows.get(one.session)?.resolved !== true),
			);
			const atWork = theirs.map(({ session }) => session);
			// Known before it is stopped: a restart between loses none. The last first, as each goes before the others.
			for (const thread of atWork.toReversed()) {
				// One paused before is to hear it already.
				if (await isToGoOn(acting, thread, root)) continue;
				const id = await enqueue(acting, thread, toHear(GO_ON), root);
				await queue.first({ id, coordinator }, root);
				waits.set(thread, id);
			}
			return { own, atWork };
		});
		if (found === undefined) return;
		const { own, atWork } = found;
		const stops = atWork.map(async (thread) => {
			const isStopped = await quieted(acting, own, thread, root);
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
		// Also where nobody waits for it any more.
		late.catch(() => undefined);
		const ends = await Promise.allSettled(stops.map((stop) => Promise.race([stop, late])));
		await pauses.stopped({ coordinator }, root);
		const failed = ends.filter((end) => end.status === "rejected");
		if (failed.length === 0 || !(await isPaused(coordinator, root))) return;
		for (const { reason } of failed) reportError("coordinator: stopping a thread to pause", reason, root);
		// One that left meanwhile is none of them.
		const { threads, working } = await standing(acting, own, root);
		const still = threads.filter(({ session }) => working.has(session)).map(({ name }) => name);
		if (still.length > 0) throw invalid("args", `coordinator: these could not be stopped: ${still.join(", ")}`);
	});
}

/** Whether a thread is still to hear that it goes on: not once people took that out, stopped or resolved it. */
async function isToGoOn({ queue, coordinator }: Pausing, thread: SessionId, root: Root): Promise<boolean> {
	const { items } = await queue.items.of.page({ coordinator }, QUEUE_MAX, root);
	// One that was sent, as before a restart, isn't told again.
	const its = items.filter((one) => one.thread === thread && !one.sent);
	const texts = await Promise.all(its.map(({ id }) => queue.text({ id }, root)));
	return texts.some((text) => text.includes(GO_ON));
}

/**
 * Stops all a thread does, its subagents too, until it is quiet, as the end of one may wake another, or work goes on.
 * What agents told it that it didn't hear yet, which a stop drops, waits with its word to go on. `false` where it did
 * nothing.
 */
async function quieted(acting: Pausing, own: Own, thread: SessionId, root: Root): Promise<boolean> {
	let isStopped = await calledOff(acting, thread, root);
	const atWork = await root.get(AtWork, { session: thread });
	const control = await root.get(SessionControl, { session: thread });
	for (let looks = 0, quiet = 0; quiet < 2; looks += 1) {
		if (looks === LOOKS_MAX) throw new Error(`coordinator: thread ${thread} goes on after each stop`);
		if (looks > 0) await sleep(LOOKS_MS, root);
		if (!(await isPaused(acting.coordinator, root))) return isStopped;
		// Stopped right after the look: hardly anything reaches it, or is heard by it, in between.
		const { conversations, unheard } = await atWork.now({ by: own.session }, root);
		quiet = conversations.length === 0 ? quiet + 1 : 0;
		if (quiet > 0) continue;
		const keep = async () => {
			if (unheard.length === 0 || !(await isToGoOn(acting, thread, root))) return;
			for (const text of unheard) await enqueue(acting, thread, toHear(text), root);
		};
		const stops = conversations.map((conversation) => control.stop({ conversation }, root));
		const [ends] = await Promise.all([Promise.all(stops), giving(acting, keep)]);
		isStopped ||= ends.some(({ stopped }) => stopped);
	}
	return isStopped;
}
