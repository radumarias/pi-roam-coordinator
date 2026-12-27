// The queue: work there was no room for waits in the store (`queue-store.ts`) and is given here, by the server, as soon
// as a thread is done, so neither a restart nor a forgetful coordinator loses any. One loop looks when something may
// have made room, and now and then. What can't start though there is room stays, with why, and is tried again; the
// coordinator is told of it once. It holds up nothing behind it.

import {
	type Ctx,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { Bell } from "./bell.ts";
import type { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore, type StoredQueued } from "./queue-store.ts";
import { isHome, type Own, ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, begin, give, QUEUE_MAX } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { heldText } from "./words.ts";
import { WorkStore } from "./work-store.ts";

type Root = Ctx<PiRoamPrincipal>;

/**
 * How long the loop waits between looks, from a ring on: a run's end is known here before its session is shown as idle,
 * so it looks again soon. The last is how often it looks with nothing going on: what kept work from starting may be gone.
 */
const WAITS_MS = [250, 500, 1_000, 2_000, 15_000] as const;

/** Gives what waits, for as long as the plugin runs (see the file's head); `bell` is the threads' folders' own. */
export function serveQueue(
	host: FacetHost<PiRoamPrincipal>,
	{ turns, bell, next }: { readonly turns: Turns; readonly bell: Bell; readonly next: Bell },
): void {
	contribute(host, coordinatorPlugin.id("queue-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			for (let at = 0; ; ) {
				const { host } = runtime.value;
				try {
					// Each in a scope of its own: what it reaches would keep sessions' workers up.
					for (const coordinator of await host.root(waitingAt, ctx))
						await host.root(async (root) => {
							const known = { store: await root.get(CoordinatorStore, {}), coordinator, turns };
							const work = await root.get(WorkStore, {});
							const queue = await root.get(QueueStore, {});
							const keep = () => connections.value;
							await given({ ...known, work, queue, bell, next, keep, host: () => host }, root);
						}, ctx);
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					reportError("coordinator: giving what waited", error, ctx);
				}
				at = (await next.wait(WAITS_MS[at]!, ctx)) ? 0 : Math.min(at + 1, WAITS_MS.length - 1);
			}
		});
		return {};
	});
}

/** The Coordinators with work that waits. */
async function waitingAt(root: Root): Promise<ReadonlySet<CoordinatorId>> {
	const { items } = await root.get(QueueStore, {});
	const found = new Set<CoordinatorId>();
	let after: string | undefined;
	do {
		const page = await items.all.page({}, 500, root, after === undefined ? {} : { after });
		for (const { coordinator } of page.items) found.add(coordinator);
		after = page.next;
	} while (after !== undefined);
	return found;
}

/** Gives a Coordinator's threads what waits, in its order, while there is room; nothing while its own session is away. */
function given(waiting: Omit<Acting, "caller">, root: Root): Promise<void> {
	const { turns, queue, coordinator } = waiting;
	return turns.in(`give:${coordinator}`, async () => {
		const own = await ownOf(waiting, root);
		if (!(await isHome(own, root))) return;
		const acting: Acting = { ...waiting, caller: { kind: "agent", session: own.session } };
		// The threads it may have hear something; what is for another waits for it to be back, or shared again.
		const now = () => standing(acting, own, root);
		const isHere = ({ threads }: Awaited<ReturnType<typeof now>>, thread: string) =>
			thread === "" || threads.some(({ session }) => session === thread);
		let isFull = false;
		for (const item of (await queue.items.of.page({ coordinator }, QUEUE_MAX, root)).items) {
			const found = await now();
			if (!isHere(found, item.thread)) continue;
			// A thread at work takes it in its own place.
			const works = item.thread !== "" && found.working.has(item.thread as SessionId);
			isFull ||= found.working.size >= own.limit;
			if (!works && isFull) continue;
			try {
				await giveOne(acting, own, item, root);
				await queue.remove({ id: item.id }, root);
			} catch (error) {
				root.abortSignal?.throwIfAborted();
				// Its thread left just now.
				if (!isHere(await now(), item.thread)) continue;
				await held(acting, own, item, error instanceof Error ? error.message : String(error), root);
			}
		}
	});
}

/** Starts or tells what `item` says, or goes on with it after a stop: what was sent already is known by its name. */
async function giveOne(acting: Acting, own: Own, item: StoredQueued, root: Root): Promise<void> {
	const { queue, work, bell } = acting;
	const { id, text, folder } = item;
	const requestId = `coordinator:queue:${id}`;
	const thread = item.thread as SessionId | "";
	if (thread === "") {
		await begin(
			acting,
			own,
			item,
			requestId,
			(session, of, kept) => queue.made({ id, thread: session, folder: of }, kept),
			root,
		);
	} else if (folder !== "") {
		await work.begin({ id: folder, session: thread, text }, root);
		bell.ring();
	} else await give(acting, own, thread, text, requestId, false, root);
}

/** Work that couldn't start: why is kept with it, and told the coordinator the first time. */
async function held({ queue }: Acting, own: Own, { id, title, why: before }: StoredQueued, why: string, root: Root) {
	if (before === "") {
		const message = {
			text: heldText(title, why),
			author: { kind: "plugin", plugin: coordinatorPlugin.name, name: "Coordinator" },
			requestId: `coordinator:held:${id}`,
			whenBusy: "followUp",
		} as const;
		await (await root.get(SessionControl, { session: own.session })).send(message, root);
	}
	await queue.held({ id, why }, root);
}
