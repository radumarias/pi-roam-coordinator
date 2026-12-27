// The queue: work there was no room for waits in the store (`queue-store.ts`) and is given here, by the server, as soon
// as a thread is done, so neither a restart nor a forgetful coordinator loses any. One loop looks when something may
// have made room, and now and then. What can't start though there is room stays, with why, and is tried again; the
// coordinator is told of it once. It holds up nothing behind it.

import {
	type Ctx,
	contribute,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { formatThrownValue, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { Bell } from "./bell.ts";
import type { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore, type StoredQueued } from "./queue-store.ts";
import { authorNamed } from "./reports.ts";
import { giving, hasRoom, waiting } from "./room.ts";
import { isHome, type Own, ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, give, handOver, isCoordinator, make } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { heldText } from "./words.ts";
import { WorkStore } from "./work-store.ts";

type Root = Ctx<PiRoamPrincipal>;

/**
 * How long the loop waits between looks, from a ring on: a run's end is known here before its session is shown as idle,
 * so it looks again soon. The last is how often it looks with nothing going on: what kept work from starting may be gone.
 */
const WAITS_MS = [250, 500, 1_000, 2_000, 15_000] as const;

/** How long what couldn't start rests before it is tried again: twice as long each time, up to the last. */
const REST_MS = { first: 15_000, last: 300_000 };

/** Until when each that couldn't start rests, and how long that is. */
type Rests = Map<string, { readonly until: number; readonly ms: number }>;

/** Gives what waits, for as long as the plugin runs (see the file's head); `bell` is the threads' folders' own. */
export function serveQueue(
	host: FacetHost<PiRoamPrincipal>,
	{ turns, bell, next }: { readonly turns: Turns; readonly bell: Bell; readonly next: Bell },
): void {
	contribute(host, coordinatorPlugin.id("queue-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			// Side by side, so a machine that takes its time holds up its own Coordinator alone. `true`: look again after.
			const under = new Map<CoordinatorId, boolean>();
			const rests: Rests = new Map();
			const givenBy = async (coordinator: CoordinatorId) => {
				const { host } = runtime.value;
				try {
					// In a scope of its own: what it reaches would keep sessions' workers up.
					await host.root(async (root) => {
						const known = { store: await root.get(CoordinatorStore, {}), coordinator, turns };
						const work = await root.get(WorkStore, {});
						const queue = await root.get(QueueStore, {});
						const keep = () => connections.value;
						await given({ ...known, work, queue, bell, next, keep, host: () => host }, rests, root);
					}, ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted !== true) reportError("coordinator: giving what waited", error, ctx);
				}
				const again = under.get(coordinator);
				under.delete(coordinator);
				if (again === true) next.ring();
			};
			for (let at = 0; ; ) {
				try {
					const found = await runtime.value.host.root(
						async (root) => (await root.get(QueueStore, {})).waiting({}, root),
						ctx,
					);
					for (const coordinator of found) {
						const isUnder = under.has(coordinator);
						under.set(coordinator, isUnder);
						if (!isUnder) void givenBy(coordinator);
					}
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					reportError("coordinator: looking for what waits", error, ctx);
				}
				at = (await next.wait(WAITS_MS[at]!, ctx)) ? 0 : Math.min(at + 1, WAITS_MS.length - 1);
			}
		});
		return {};
	});
}

/** Gives a Coordinator's threads what waits, in its order, while there is room; nothing while its own session is away. */
async function given(known: Omit<Acting, "caller">, rests: Rests, root: Root): Promise<void> {
	const tried = new Set<string>();
	/** Gives the next that may go; `false` for none. A turn each: others change the queue or start work in between. */
	const one = async () => {
		const own = await ownOf(known, root);
		if (!(await isHome(own, root))) return false;
		const acting: Acting = { ...known, caller: { kind: "agent", session: own.session } };
		const found = await standing(acting, own, root);
		const isFull = !hasRoom(own, found);
		// A thread at work takes it in its own place.
		const works = ({ thread }: StoredQueued) => found.working.has(thread as SessionId);
		const now = Date.now();
		const isResting = ({ id, why }: StoredQueued) => why !== "" && (rests.get(id)?.until ?? 0) > now;
		const items = await waiting(acting, found, root);
		// What kept it from starting may be gone by the time there is room.
		if (isFull)
			for (const { id, why } of items.filter((item) => item.why !== "" && !works(item)))
				if (why !== "") await known.queue.held({ id, why: "" }, root);
		const item = items.find((item) => !tried.has(item.id) && !isResting(item) && (works(item) || !isFull));
		if (item === undefined) return false;
		tried.add(item.id);
		try {
			await giveOne(acting, own, item, root);
			await known.queue.remove({ id: item.id, coordinator: known.coordinator }, root);
			rests.delete(item.id);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			const { threads } = await standing(acting, own, root);
			const thread = threads.find(({ session }) => session === item.thread);
			// Its thread left just now: it waits for that.
			if (item.thread !== "" && thread === undefined) return true;
			const ms = Math.min((rests.get(item.id)?.ms ?? REST_MS.first / 2) * 2, REST_MS.last);
			rests.set(item.id, { until: Date.now() + ms, ms });
			await held(acting, own, item, thread?.name, formatThrownValue(error).replace(/^coordinator: /, ""), root);
		}
		return true;
	};
	while (await giving(known, one));
}

/** Starts or tells what `item` says, or goes on with it after a stop: what was sent already is known by its name. */
async function giveOne(acting: Acting, own: Own, item: StoredQueued, root: Root): Promise<void> {
	const { queue } = acting;
	const { id, title, text } = item;
	const requestId = `coordinator:queue:${id}`;
	const thread = item.thread as SessionId | "";
	if (title === "") {
		await queue.sending({ id }, root);
		return give(acting, own, thread as SessionId, text, requestId, false, root);
	}
	const made =
		thread === ""
			? await make(acting, own, item, (thread, folder, kept) => queue.made({ id, thread, folder }, kept), root)
			: { thread, folder: item.folder };
	await handOver(acting, own, { ...made, task: item, requestId }, root);
}

/** Work that couldn't start: why is kept with it, and told the coordinator the first time. */
async function held(
	{ queue }: Acting,
	own: Own,
	{ id, title, thread, told }: StoredQueued,
	name: string | undefined,
	why: string,
	root: Root,
): Promise<void> {
	await queue.held({ id, why }, root);
	if (told) return;
	const text = heldText({ id, title, thread, name: name ?? "", why });
	try {
		const control = await root.get(SessionControl, { session: own.session });
		const author = authorNamed("Coordinator");
		await control.send({ text, author, requestId: `coordinator:held:${id}`, whenBusy: "followUp" }, root);
		await queue.told({ id }, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		reportError("coordinator: telling what could not start", error, root);
	}
}

/**
 * Changes the queue's order, or takes work out: the coordinator's, and anyone's who may mark threads in its workspace,
 * `opened` where they hold it: a role in one thread alone is none over the others' work.
 */
export function arrange(
	acting: Acting,
	opened: WorkspaceId,
	{ id, to }: { readonly id: string; readonly to: "first" | "out" },
	ctx: Root,
): Promise<null> {
	const { caller, queue, coordinator, next } = acting;
	// Not while it is being given.
	return giving(acting, () =>
		acting.host().root(async (root) => {
			const own = await ownOf(acting, root);
			if (caller.kind === "agent") await isCoordinator(acting, own, root);
			else if (opened !== own.place) throw forbidden("coordinator: the queue is changed in its workspace");
			const item = { id, coordinator };
			const isThere = await (to === "first" ? queue.first(item, root) : queue.remove(item, root));
			if (!isThere)
				throw invalid("args", `coordinator: nothing with the id ${id} waits: it started, or was taken out`);
			next.ring();
			return null;
		}, ctx),
	);
}
