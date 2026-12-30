// Runs that failed on their model's usage limit go on by themselves (`limit.ts` says when). As a run ends, `limited`
// notes that it is to be tried again; one loop (`serveLimits`) does so once it is time: a thread through the queue, as all
// it is given, before what else waits there, and the coordinator in its own chat. Whoever gives one something meanwhile
// has it go on at once; what comes of that counts. Stopping or resolving a thread has it stay as it is.

import {
	type Ctx,
	contribute,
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
import { againAt, isLimit } from "./limit.ts";
import { LimitStore } from "./limit-store.ts";
import { authorNamed } from "./maker.ts";
import { AtWork } from "./own.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore } from "./queue-store.ts";
import { enqueueFirst, giving, type Queueing } from "./room.ts";
import type { Run } from "./run.ts";
import { whenDue } from "./scope.ts";
import { type Known, namedAt, type Own, ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";
import { GO_ON_FROM_THERE, limitedText } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** What a session hears once it is tried again. */
const GO_ON = `Your last run ended at your model's usage limit, which may have reset by now. ${GO_ON_FROM_THERE}`;

/** How long until one that does something else once it is time is looked at again. */
const BUSY_MS = 60_000;

/**
 * Run `run` of `session` of `own` as its report is to say it, and whether it `goesOn`: one that failed on a limit is
 * tried again, which is noted, and says so; nothing is reported of those tries that fail as well until there are no more.
 * A Private session is left to its people: nothing is given to it here.
 */
export async function limited(
	{ coordinator }: Known,
	own: Own,
	session: SessionId,
	run: Run,
	root: Root,
): Promise<{ readonly ran: Run; readonly goesOn: boolean }> {
	const limits = await root.get(LimitStore, {});
	const before = await limits.of({ session }, root);
	/** Whether this run was a try: one that someone gave more before its time wasn't tried by us. */
	const isTry = before?.at === NO_TIME;
	const tries = (before?.tries ?? 1) + (isTry ? 1 : 0);
	const isIt = run.outcome === "failed" && isLimit(run.text) && (await namedAt(own, session, root)) !== undefined;
	const again = isIt ? againAt(run.text, tries, run.endedAt) : undefined;
	if (again === undefined) {
		if (before !== null) await limits.forget({ session }, root);
		return { ran: run, goesOn: false };
	}
	await limits.put({ coordinator, session, tries, at: again.at }, root);
	return {
		ran: { ...run, text: limitedText({ ...again, why: run.text }), work: run.work && !isTry },
		// People see in the list when a thread goes on; that the coordinator does nothing until then they are told, once.
		goesOn: session !== own.session || isTry,
	};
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
						const known = { store: await root.get(CoordinatorStore, {}), coordinator, turns };
						const queue = await root.get(QueueStore, {});
						const sessions = rows.map(({ session }) => session);
						const own = await ownOf(known, root);
						// In turn with what is given, stopped and resolved.
						await giving(known, () => threadsGoOn({ ...known, queue }, own, sessions, root));
						next.ring();
						if (sessions.includes(own.session)) await ownGoesOn(own, root);
					},
					what: "going on after a usage limit",
				},
				ctx,
			),
		);
		return {};
	});
}

/** When `session` was to go on, where that is past; `undefined`: it isn't, or was called off or ran again meanwhile. */
async function dueAt(session: SessionId, root: Root) {
	const row = await (await root.get(LimitStore, {})).of({ session }, root);
	return row === null || row.at === NO_TIME || row.at > epochNow() ? undefined : row.at;
}

/** Has those of `sessions` go on that are threads: after what they do now, and not those that are nobody's here by now. */
async function threadsGoOn(
	known: Known & Pick<Queueing, "queue">,
	own: Own,
	sessions: readonly SessionId[],
	root: Root,
): Promise<void> {
	const limits = await root.get(LimitStore, {});
	const { threads, working } = await standing(known, own, root);
	const here = new Set(threads.map(({ session }) => session));
	for (const session of sessions) {
		if (session === own.session) continue;
		const from = await dueAt(session, root);
		if (from === undefined) continue;
		if (!here.has(session)) await limits.forget({ session }, root);
		else if (working.has(session)) await limits.move({ session, from, to: epochOf(epochNow() + BUSY_MS) }, root);
		else {
			await enqueueFirst(known, session, GO_ON, root);
			await limits.move({ session, from, to: NO_TIME }, root);
		}
	}
}

/** Has the coordinator go on in its own chat, after what it does now. */
async function ownGoesOn(own: Own, root: Root): Promise<void> {
	const { session } = own;
	const limits = await root.get(LimitStore, {});
	const from = await dueAt(session, root);
	if (from === undefined) return;
	const name = await namedAt(own, session, root);
	if (name === undefined) {
		await limits.forget({ session }, root);
		return;
	}
	const { conversations } = await (await root.get(AtWork, { session })).now({ by: session }, root);
	if (conversations.length > 0) {
		await limits.move({ session, from, to: epochOf(epochNow() + BUSY_MS) }, root);
		return;
	}
	const requestId = `coordinator:limit:${session}:${from}`;
	const control = await root.get(SessionControl, { session });
	await control.send({ text: GO_ON, author: authorNamed(name), requestId, whenBusy: "followUp" }, root);
	await limits.move({ session, from, to: NO_TIME }, root);
}
