// Runs that failed on their model's usage limit go on by themselves (`limit.ts` says when). As a run ends, `limited`
// notes that it is to be tried again; one loop (`serveLimits`) does so once it is time: a thread through the queue, as all
// it is given, before what else waits there, and the coordinator in its own chat. Whoever gives one something meanwhile
// has it go on at once; what comes of that counts. Stopping or resolving a thread has it stay as it is.

import {
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	NO_TIME,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { Bell } from "./bell.ts";
import type { CoordinatorId } from "./contract.ts";
import { againAt, isLimit } from "./limit.ts";
import { LimitStore } from "./limit-store.ts";
import { authorNamed } from "./maker.ts";
import { AtWork } from "./own.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore } from "./queue-store.ts";
import { enqueueFirst, giving, type Queueing, waitsWith } from "./room.ts";
import type { Run } from "./run.ts";
import { whenDue } from "./scope.ts";
import { coordinatorAt, type Known, limitsOf, namedAt, type Own, ownOf, placed, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";
import { LIMIT_GO_ON, limitedText } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long until one that does something else once it is time is looked at again. */
const BUSY_MS = 60_000;

/** How many tools a try calls at least that got on with the work, rather than only looked at how it stands. */
const WORK_CALLS = 5;

/**
 * Run `run` of `session` of `own` as its report is to say it, and whether it `goesOn`: one that failed on a limit is
 * tried again, which is noted, and says so; nothing is reported of those tries that fail as well until there are no more.
 * A Private session is left to its people: nothing is given to it here. So is one that `isTheirs` by now: it waits for an
 * answer, which has it run, or was resolved.
 */
export async function limited(
	{ coordinator }: Known,
	own: Own,
	session: SessionId,
	{ run, isTheirs }: { readonly run: Run; readonly isTheirs: boolean },
	root: Root,
): Promise<{ readonly ran: Run; readonly goesOn: boolean }> {
	const limits = await root.get(LimitStore, {});
	const before = await limits.of({ session }, root);
	// Of what went before it wasn't told yet, as someone else had it run, it needn't be any more.
	const isLeft = before?.at === NO_TIME && (await takenBack(before.coordinator, session, root));
	/** Whether this run was a try, and not one that someone gave it. */
	const isTry = before?.at === NO_TIME && !isLeft;
	// One that got on before it reached the limit again begins anew.
	const tries = before === null || (run.calls ?? 0) >= WORK_CALLS ? 1 : before.tries + (isTry ? 1 : 0);
	const { text, endedAt, outcome } = run;
	const passes = outcome === "failed" && !isTheirs && isLimit(text, endedAt);
	const isIt = passes && (await namedAt(own, session, root)) !== undefined;
	const again = isIt ? againAt(text, tries, endedAt) : undefined;
	if (again === undefined) {
		if (before !== null) await limits.forget({ session }, root);
		return { ran: run, goesOn: false };
	}
	await limits.put({ coordinator, session, tries, at: again.at }, root);
	return {
		ran: { ...run, text: limitedText({ ...again, why: text }), work: run.work && !isTry },
		// People see in the list when a thread goes on; that the coordinator does nothing until then they are told, once.
		goesOn: session !== own.session || before !== null,
	};
}

/** Takes back that `session` is to go on, where that still waits; whether it did. */
async function takenBack(coordinator: CoordinatorId, session: SessionId, root: Root): Promise<boolean> {
	const queue = await root.get(QueueStore, {});
	const word = await waitsWith({ queue, coordinator }, session, LIMIT_GO_ON, root);
	// With more to it that stays: it is work of its own.
	if (word?.text === LIMIT_GO_ON) await queue.remove({ id: word.id, coordinator }, root);
	return word !== undefined;
}

/** Notes that `session` ran since and nothing is known of how that ended: no try is needed any more. */
export async function limitUnknown(session: SessionId, root: Root): Promise<void> {
	const limits = await root.get(LimitStore, {});
	const row = await limits.of({ session }, root);
	if (row === null) return;
	if (row.at === NO_TIME) await takenBack(row.coordinator, session, root);
	await limits.forget({ session }, root);
}

/** Has those of `sessions`, threads of `coordinator` now, go on there that were moved from another project meanwhile. */
export async function limitsMoved(
	coordinator: CoordinatorId,
	sessions: readonly SessionId[],
	root: Root,
): Promise<void> {
	const limits = await root.get(LimitStore, {});
	for (const row of (await limitsOf(sessions, root)).values()) {
		const { session } = row;
		if (row.coordinator === coordinator) continue;
		// The word it waited for is in the other's queue.
		const isLeft = row.at === NO_TIME && (await takenBack(row.coordinator, session, root));
		// Unless a run of it ended meanwhile, which says more.
		await limits.move({ session, coordinator, from: row.at, to: isLeft ? epochNow() : row.at }, root);
	}
}

/** Has sessions go on once it is time, for as long as the plugin runs (see the file's head). */
export function serveLimits(
	host: FacetHost<PiRoamPrincipal>,
	{ turns, next, resets }: { readonly turns: Turns; readonly next: Bell; readonly resets: Bell },
): void {
	contribute(host, coordinatorPlugin.id("limits"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive((ctx) =>
			whenDue(
				{
					host: () => runtime.value.host,
					bell: resets,
					look: async (now, root) => {
						const found = await (await root.get(LimitStore, {})).due({ at: now }, root);
						return { ...found, due: Map.groupBy(found.due, (row) => row.coordinator) };
					},
					act: async (coordinator, rows, root) => {
						const store = await root.get(CoordinatorStore, {});
						const known = { store, coordinator, turns, resets, queue: await root.get(QueueStore, {}) };
						const sessions = rows.map(({ session }) => session);
						const own = await ownOf(known, root);
						// Archived with its workspace, they go on once that is back.
						if ((await placed(own.place, root)) === undefined) return;
						// In turn with what is given, stopped and resolved.
						await giving(known, () => threadsGoOn(known, own, sessions, root));
						next.ring();
						if (sessions.includes(own.session)) await ownGoesOn(known, own, root);
					},
					what: "going on after a usage limit",
				},
				ctx,
			),
		);
		return {};
	});
}

/** A Coordinator, and what has the loop look again. */
type Resuming = Known & Pick<Queueing, "queue"> & { readonly resets: Bell };

/**
 * Has `session` go on by `tell`, unless it was called off or ran again meanwhile: after what it does now (`isBusy`). One
 * that isn't here for everyone any more (`isHere`) is left to its people, or to the coordinator it was moved to.
 */
async function goOn(
	known: Resuming,
	session: SessionId,
	{ isHere, isBusy }: { readonly isHere: boolean; readonly isBusy: () => boolean | Promise<boolean> },
	tell: (at: EpochMs) => Promise<unknown>,
	root: Root,
): Promise<void> {
	const limits = await root.get(LimitStore, {});
	const row = await limits.of({ session }, root);
	if (row === null || row.at === NO_TIME || row.at > epochNow()) return;
	if (!isHere) {
		const at = await placed(session, root);
		const now = at === undefined || at.private ? undefined : await coordinatorAt(known, at.parent, root);
		if (now === undefined) {
			await limits.forget({ session }, root);
			return;
		}
		await limitsMoved(now.coordinator, [session], root);
		known.resets.ring();
		return;
	}
	if (await isBusy()) {
		await limits.move({ session, from: row.at, to: epochOf(epochNow() + BUSY_MS) }, root);
		return;
	}
	await tell(row.at);
	await limits.move({ session, from: row.at, to: NO_TIME }, root);
}

/** Has those of `sessions` go on that are threads, through the queue. */
async function threadsGoOn(known: Resuming, own: Own, sessions: readonly SessionId[], root: Root): Promise<void> {
	const { threads, working } = await standing(known, own, root);
	const here = new Set(threads.map(({ session }) => session));
	// The last first, as each goes before the others.
	for (const session of sessions.toReversed()) {
		if (session === own.session) continue;
		const stands = { isHere: here.has(session), isBusy: () => working.has(session) };
		await goOn(known, session, stands, () => enqueueFirst(known, session, LIMIT_GO_ON, root), root);
	}
}

/** Has the coordinator go on in its own chat. */
async function ownGoesOn(known: Resuming, own: Own, root: Root): Promise<void> {
	const { session } = own;
	const name = await namedAt(own, session, root);
	const isBusy = async () =>
		(await (await root.get(AtWork, { session })).now({ by: session }, root)).conversations.length > 0;
	const tell = async (at: EpochMs) => {
		const control = await root.get(SessionControl, { session });
		const requestId = `coordinator:limit:${session}:${at}`;
		const author = authorNamed(name ?? "");
		await control.send({ text: LIMIT_GO_ON, author, requestId, whenBusy: "followUp" }, root);
	};
	await goOn(known, session, { isHere: name !== undefined, isBusy }, tell, root);
}
