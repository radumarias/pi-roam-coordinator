// The queue: work there was no room for waits in the store (`queue-store.ts`) and is given here, by the server, as soon
// as a thread is done, so neither a restart nor a forgetful coordinator loses any. One loop looks when something may
// have made room, and now and then. What can't start though there is room stays, with why, and is tried again; the
// coordinator is told of it once. It holds up nothing behind it.

import {
	type Ctx,
	contribute,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { formatThrownValue, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { AdviceStore } from "./advice-store.ts";
import { modelFor } from "./beginning.ts";
import type { Bell } from "./bell.ts";
import type { CoordinatorId } from "./contract.ts";
import { heard } from "./follow-store.ts";
import { isNewsStill } from "./following.ts";
import { LimitStore } from "./limit-store.ts";
import { authorNamed } from "./maker.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { explores, isNews, onlyReads, QueueStore, type StoredQueued } from "./queue-store.ts";
import { giving, hasRoom, nextOf, QUEUE_MAX, waiting } from "./room.ts";
import { Beside, scoped } from "./scope.ts";
import { isHome, type Own, ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, give, handOver, inWorkspace, make } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { type Held, heldText, LIMIT_GO_ON } from "./words.ts";
import { WorkStore } from "./work-store.ts";
import { repositoriesFor } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/**
 * How long the loop waits between looks, from a ring on: a run's end is known here before its session is shown as idle,
 * so it looks again soon. The last is how often it looks with nothing going on: what kept work from starting may be gone.
 */
const WAITS_MS = [250, 500, 1_000, 2_000, 15_000] as const;

/** How long what couldn't start rests before it is tried again: twice as long each time, up to the last. */
const REST_MS = { first: 15_000, last: 300_000 };

/** Why the look through a new project waits where no model is chosen. */
const NO_MODEL = "no model is chosen for new threads yet";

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
			const beside = new Beside(next);
			const rests: Rests = new Map();
			const givenBy = (coordinator: CoordinatorId) => {
				const { host } = runtime.value;
				const gives = async (root: Root) => {
					const known = { store: await root.get(CoordinatorStore, {}), coordinator, turns };
					const work = await root.get(WorkStore, {});
					const queue = await root.get(QueueStore, {});
					const keep = () => connections.value;
					await given({ ...known, work, queue, bell, next, keep, host: () => host }, rests, root);
				};
				return scoped(host, gives, "giving what waited", ctx);
			};
			let rung = false;
			try {
				for (let at = 0; ; ) {
					try {
						const found = await runtime.value.host.root(
							async (root) => (await root.get(QueueStore, {})).waiting({}, root),
							ctx,
						);
						for (const coordinator of found) beside.start(coordinator, rung, () => givenBy(coordinator));
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						reportError("coordinator: looking for what waits", error, ctx);
					}
					rung = await next.wait(WAITS_MS[at]!, ctx);
					at = rung ? 0 : Math.min(at + 1, WAITS_MS.length - 1);
				}
			} finally {
				await beside.ended();
			}
		});
		return {};
	});
}

/** Gives a Coordinator's threads what waits, in its order, while there is room; nothing while its own session is away. */
async function given(known: Omit<Acting, "caller">, rests: Rests, root: Root): Promise<void> {
	const tried = new Set<string>();
	const untold: Held[] = [];
	/**
	 * What keeps every new thread that changes code from starting, by the repositories it works in (see `troubleWith`);
	 * asked once for each set of them.
	 */
	const troubles = new Map<string, { readonly error?: unknown }>();
	const keyOf = (item: StoredQueued) => JSON.stringify(item.repositories);
	/** The look through the project for which there is a model. */
	let modelled = "";
	/**
	 * Gives the next that may go; `false` for none, or it where something must be known first: what trouble there is, or
	 * for a look through the project whether there is a model for it. A turn each: others
	 * change the queue or start work in between.
	 */
	const one = async () => {
		const own = await ownOf(known, root);
		if (!(await isHome(own, root))) return false;
		const acting: Acting = { ...known, caller: { kind: "agent", session: own.session } };
		const found = await standing(acting, own, root);
		const now = Date.now();
		const items = await waiting(acting, found, root);
		const item = nextOf(items, {
			// Not behind what its thread does now: a Stop of that would drop it.
			mayGo: ({ thread }) => hasRoom(own, found) && !found.working.has(thread as SessionId),
			rests: ({ id, why }) => tried.has(id) || (why !== "" && (rests.get(id)?.until ?? 0) > now),
		});
		if (item === undefined) return false;
		if (item.thread === "" && explores(item.id) && item.id !== modelled) return item;
		const plans = item.thread === "" && item.code;
		const trouble = plans ? troubles.get(keyOf(item)) : undefined;
		if (plans && trouble === undefined) return item;
		tried.add(item.id);
		try {
			if (trouble?.error !== undefined) throw trouble.error;
			// Sent before a stop, it is told again by its name: whether it heard it isn't known.
			if (!isNews(item.id) || item.sent || (await isNewsStill(known.coordinator, item, found, root))) {
				await giveOne(acting, own, item, root);
				await heard(item, root);
			}
			await known.queue.remove({ id: item.id, coordinator: known.coordinator }, root);
			rests.delete(item.id);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			// Looked at again, it comes back if it still holds.
			if (isNews(item.id)) {
				await known.queue.remove({ id: item.id, coordinator: known.coordinator }, root);
				reportError("coordinator: telling news of a pull request", error, root);
				return true;
			}
			// Its thread may have been made, or have left just now: then it waits for that.
			const { threads } = await standing(acting, own, root);
			const row = (await waiting(acting, { ...found, threads }, root)).find(({ id }) => id === item.id);
			if (row === undefined) return true;
			const name = threads.find(({ session }) => session === row.thread)?.name ?? "";
			const ms = Math.min((rests.get(item.id)?.ms ?? REST_MS.first / 2) * 2, REST_MS.last);
			rests.set(item.id, { until: Date.now() + ms, ms });
			const why = formatThrownValue(error).replace(/^coordinator: /, "");
			await known.queue.held({ id: item.id, why }, root);
			if (!item.told) untold.push({ ...row, name, why });
		}
		return true;
	};
	for (;;) {
		const next = await giving(known, one);
		if (next === false) break;
		if (next === true) continue;
		// Outside the turn: a machine that takes its time would hold up what the coordinator and people do meanwhile.
		if (!explores(next.id)) troubles.set(keyOf(next), await troubleWith(known, next, root));
		else if (await hasModel(known, root)) modelled = next.id;
		else {
			tried.add(next.id);
			if (next.why !== NO_MODEL) await known.queue.held({ id: next.id, why: NO_MODEL }, root);
		}
	}
	if (untold.length > 0) await tellHeld(known, untold, root);
}

/**
 * Whether there is a model for a look through a new project (`advice.ts`): it may be asked for with the workspace itself,
 * before anyone chose one, and its run would end at once. People see why it waits; the coordinator has no model either.
 */
async function hasModel(known: Omit<Acting, "caller">, root: Root): Promise<boolean> {
	try {
		return (await modelFor(await ownOf(known, root), root)) !== null;
	} catch {
		root.abortSignal?.throwIfAborted();
		// Which there are isn't known yet: then its start says so.
		return true;
	}
}

/** What keeps threads that change code in `repositories` from starting now. */
async function troubleWith(
	known: Omit<Acting, "caller">,
	{ repositories }: StoredQueued,
	root: Root,
): Promise<{ readonly error?: unknown }> {
	try {
		await repositoriesFor(known, await ownOf(known, root), repositories, root);
		return {};
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		return { error };
	}
}

/** Starts or tells what `item` says, or goes on with it after a stop: what was sent already is known by its name. */
async function giveOne(acting: Acting, own: Own, item: StoredQueued, root: Root): Promise<void> {
	const { queue } = acting;
	const { id, title } = item;
	const requestId = `coordinator:queue:${id}`;
	const thread = item.thread as SessionId | "";
	if (title === "") {
		await queue.sending({ id }, root);
		const text = await queue.text({ id }, root);
		// With more to it than to go on after a usage limit it is no try but work, which is heard of.
		if (text !== LIMIT_GO_ON && text.includes(LIMIT_GO_ON))
			await (await root.get(LimitStore, {})).forget({ session: thread as SessionId }, root);
		return give(acting, own, thread as SessionId, text, requestId, false, root);
	}
	const made =
		thread === ""
			? await make(
					acting,
					own,
					{ ...item, readOnly: onlyReads(id), needs: explores(id) },
					async (thread, folder, kept) => {
						const { coordinator } = acting;
						// Before it is told anything: from then on it runs nothing.
						if (explores(id))
							await (await kept.get(AdviceStore, {})).explored({ coordinator, session: thread }, kept);
						// Its own reference: the loop's ends with the plugin's version, and the thread is there.
						await (await kept.get(QueueStore, {})).made({ id, thread, folder }, kept);
					},
					root,
				)
			: { thread, folder: item.folder };
	const text = await queue.text({ id }, root);
	await handOver(acting, own, { ...made, text, line: item.line, requestId }, root);
}

/** Tells the coordinator what couldn't start, once for each and all in one message: often one thing keeps them all. */
async function tellHeld(known: Omit<Acting, "caller">, untold: readonly Held[], root: Root): Promise<void> {
	try {
		const own = await ownOf(known, root);
		if (!(await isHome(own, root))) return;
		const control = await root.get(SessionControl, { session: own.session });
		const requestId = `coordinator:held:${untold[0]!.id}:${untold.length}`;
		const author = authorNamed("Coordinator");
		await control.send({ text: heldText(untold), author, requestId, whenBusy: "followUp" }, root);
		for (const { id } of untold) await known.queue.told({ id }, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		reportError("coordinator: telling what could not start", error, root);
	}
}

/** Changes the queue's order, or takes work out (see `inWorkspace` for who may). */
export function arrange(
	acting: Acting,
	opened: WorkspaceId,
	{ id, to }: { readonly id: string; readonly to: "first" | "out" },
	ctx: Root,
): Promise<null> {
	const { queue, coordinator, next } = acting;
	const act = async (_own: Own, root: Root) => {
		const item = { id, coordinator };
		const text = to === "out" ? await queue.text({ id }, root) : "";
		const { items } = to === "out" ? await queue.items.of.page({ coordinator }, QUEUE_MAX, root) : { items: [] };
		const isThere = await (to === "first" ? queue.first(item, root) : queue.remove(item, root));
		if (!isThere) throw invalid("args", `coordinator: nothing with the id ${id} waits: it started, or was taken out`);
		const taken = items.find((one) => one.id === id);
		if (taken !== undefined && isNews(id)) await heard(taken, root);
		// Nor does it go on after its usage limit, which was to be said there.
		if (taken !== undefined && text.includes(LIMIT_GO_ON))
			await (await root.get(LimitStore, {})).forget({ session: taken.thread as SessionId }, root);
		next.ring();
		return null;
	};
	// Not while it is being given.
	return giving(acting, () => inWorkspace(acting, opened, act, ctx));
}
