// Runs that failed on their model's usage limit go on by themselves (`limit.ts` says when). As a run ends, `limited`
// notes that it is to be tried again; one loop (`serveLimits`) does so once it is time: a thread through the queue, as all
// it is given, before what else waits there, and the coordinator in its own chat. Whoever gives one something meanwhile
// has it go on at once; what comes of that counts. Stopping or resolving a thread has it stay as it is.

import {
	type Ctx,
	contribute,
	epochNow,
	type FacetHost,
	NO_TIME,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { Bell } from "./bell.ts";
import { againAt, isLimit, resetOf } from "./limit.ts";
import { LimitStore } from "./limit-store.ts";
import { AtWork } from "./own.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore } from "./queue-store.ts";
import { enqueue, giving, toHear } from "./room.ts";
import type { Run } from "./run.ts";
import { whenDue } from "./scope.ts";
import { type Known, namedAt, ownOf } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";
import { limitedText } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** What a session hears once it is tried again. */
const GO_ON =
	"Your last run ended at your model's usage limit, which may have reset by now. See what is done already, then go on " +
	"where you were, unless people told you otherwise since.";

/**
 * Run `run` of `session` as its report is to say it, and whether it `goesOn`: one that failed on a limit is tried again,
 * which is noted, and says so; of those that fail as well after it nothing is said until there are no more.
 */
export async function limited(
	{ coordinator }: Known,
	session: SessionId,
	run: Run,
	root: Root,
): Promise<{ readonly ran: Run; readonly goesOn: boolean }> {
	const limits = await root.get(LimitStore, {});
	const before = await limits.of({ session }, root);
	// One that someone gave more before its time wasn't tried by us.
	const tries = before === null ? 1 : before.at === NO_TIME ? before.tries + 1 : before.tries;
	const at = run.outcome === "failed" && isLimit(run.text) ? againAt(run.text, tries, run.endedAt) : undefined;
	if (at === undefined) {
		await limits.forget({ session }, root);
		return { ran: run, goesOn: false };
	}
	await limits.put({ coordinator, session, tries, at }, root);
	const isKnown = resetOf(run.text, run.endedAt) !== undefined;
	const text = limitedText({ at, isKnown, why: run.text });
	return { ran: { ...run, text, news: run.news && before === null }, goesOn: true };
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
						for (const { session } of rows)
							await giving(known, () => goOn({ ...known, queue, next }, session, root));
						next.ring();
					},
					what: "going on after a usage limit",
				},
				ctx,
			),
		);
		return {};
	});
}

/** Has `session` go on, unless it does already, or isn't here for everyone any more. */
async function goOn(
	known: Known & Parameters<typeof enqueue>[0] & { readonly next: Bell },
	session: SessionId,
	root: Root,
): Promise<void> {
	const limits = await root.get(LimitStore, {});
	// As it is now: it may have been stopped, or its run have ended again.
	const row = await limits.of({ session }, root);
	if (row === null || row.at === NO_TIME || row.at > epochNow()) return;
	const own = await ownOf(known, root);
	const name = await namedAt(own, session, root);
	if (name === undefined) {
		await limits.forget({ session }, root);
		return;
	}
	const { conversations } = await (await root.get(AtWork, { session })).now({ by: own.session }, root);
	const isAtWork = conversations.length > 0;
	if (!isAtWork && session === own.session) {
		const control = await root.get(SessionControl, { session });
		const author = { kind: "plugin", plugin: coordinatorPlugin.name, name } as const;
		const requestId = `coordinator:limit:${session}:${row.at}`;
		await control.send({ text: GO_ON, author, requestId, whenBusy: "followUp" }, root);
	} else if (!isAtWork) {
		const id = await enqueue(known, session, toHear(GO_ON), root);
		await known.queue.first({ id, coordinator: known.coordinator }, root);
	}
	await limits.tried({ session }, root);
}
