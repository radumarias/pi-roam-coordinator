// What a coordinator begins with where no model is set for new sessions: the first one offered. And what a thread begins
// with where its workspace has nothing set for them: the coordinator's own. Without a model Roam ends each run of it at
// once. Without a folder each session gets an empty one of its own, so what a thread made was not where people, the
// coordinator or the next thread look for it.

import {
	appendedPath,
	type Context,
	type Ctx,
	epochNow,
	idOf,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	type SessionId,
	sleep,
	ThingsList,
	until,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type ProviderRows, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { Gives, NEW_AGENTS } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { modelOfferedCheck, nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { type Own, placed } from "./standing.ts";
import { WorkStore } from "./work-store.ts";

/** How long a thread's worker may take to say that it has its model. */
const KNOWN_MS = 2_000;

/** How long the workspace's providers may take to say which models they have. */
const OFFERED_MS = 10_000;

/** How long they may take where nobody waits for the answer. */
const BRIEF_MS = 1_000;

type Root = Ctx<PiRoamPrincipal>;

/** The first model the nearest provider with any offers (they come nearest last), as Roam's own forms begin with it. */
export function firstOffered(rows: readonly ProviderRows[]): ModelChoice | null {
	const row = rows.findLast(({ models }) => models.length > 0);
	const first = row?.models[0];
	return row === undefined || first === undefined
		? null
		: { provider: row.provider, model: first.model, thinking: "medium" };
}

/** What `asked` of the models answers, else `late`: that waits for every provider to say which it has. */
export async function inTime<T>(asked: Promise<T>, root: Context, late: () => T, ms = OFFERED_MS): Promise<T> {
	const over = new AbortController();
	try {
		return await Promise.race([asked, sleep(ms, withAbortSignal(over.signal, root)).then(late)]);
	} finally {
		over.abort();
	}
}

/** Refuses what needs to know the models: no answer yet is neither a yes nor a no. */
function notKnown(): never {
	throw invalid("args", "coordinator: which models there are isn't known yet: try again in a minute");
}

/** The first model new sessions in `place` are offered; `null` with none, or while that isn't known after `ms`. */
async function modelOffered(place: WorkspaceId, root: Root, ms: number): Promise<ModelChoice | null> {
	const models = await root.get(SessionModels, { workspace: place, agents: "new" });
	const listed = until(models.complete, (isComplete) => isComplete, root).then(() =>
		withTicks(models, "worker")?.list({}, root),
	);
	return firstOffered((await inTime(listed, root, () => undefined, ms)) ?? []);
}

/** What the coordinator's own session in `place` begins with: what is set for new ones, else the first offered. */
export const ownModel = async (place: WorkspaceId, root: Root, ms = OFFERED_MS): Promise<ModelChoice | null> =>
	(await nearestDefaults(place, root)).model ?? (await modelOffered(place, root, ms));

/**
 * Refuses a `model` new sessions in `place` aren't offered, as Roam does. While that isn't known, one that `isAsked` for
 * is refused, too; any other passes soon, since nobody asked for it to be waited for.
 */
export async function checkOffered(place: WorkspaceId, model: ModelChoice, root: Root, isAsked = false): Promise<void> {
	const asked = modelOfferedCheck(place, model);
	if (asked.kind !== "check") return;
	await (isAsked ? inTime(asked.check(root), root, notKnown) : inTime(asked.check(root), root, () => {}, BRIEF_MS));
}

/** Session `session`'s agent, and the model and the place its main conversation works with, `null` for none. */
async function agentOf(session: SessionId, root: Root) {
	const { list } = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list, () => true, root)).rows;
	const thing = row && idOf(AgentKind, row);
	if (thing === undefined) return undefined;
	const agent = await root.get(AgentKind.contract, { workspace: session, thing });
	const { rows } = await until(agent.settings, () => true, root);
	const chosen = rows.find(({ conversation }) => conversation === agent.main.value);
	return {
		agent,
		model: chosen?.model ?? agent.model.value,
		location: chosen?.location ?? agent.location.value,
	};
}

/** What the coordinator itself works with and where; none while its session is archived or not made yet. */
async function ownAgent({ session }: Own, root: Root) {
	return session === "" || (await placed(session, root)) === undefined ? undefined : agentOf(session, root);
}

/**
 * What a thread works with where nobody named a model: what its workspace has set, else the coordinator's own; `null`
 * too where that is for the coordinator's session alone.
 */
export async function modelFor(own: Own, root: Root): Promise<ModelChoice | null> {
	const { model: set } = await nearestDefaults(own.place, root);
	const model = set ?? (await ownAgent(own, root))?.model ?? null;
	if (set !== null || model === null) return model;
	const offered = async () =>
		listOffers(await root.get(SessionModels, { workspace: own.place, agents: "new" }), model, root);
	// Whatever else is started or told waits for this.
	return (await inTime(offered(), root, notKnown)) ? model : null;
}

/**
 * The folder threads work in, or have theirs made from where it is in a repository: what their workspace has set, else
 * where the coordinator itself works (`own`), on a machine the workspace's agents may use. None where each session gets
 * an empty one of its own.
 */
export async function workPlace(
	own: Own,
	root: Root,
): Promise<{ readonly location: Location; readonly own: boolean } | undefined> {
	const { location: set } = await nearestDefaults(own.place, root);
	// New folders may be what people chose.
	if (set !== null) return set.kind === "folder" ? { location: set.location, own: false } : undefined;
	const location = (await ownAgent(own, root))?.location ?? null;
	// Everyone in the workspace sees the files where its threads work: a Private session's stay its people's.
	if (location === null || (await placed(own.session, root))?.private !== false) return undefined;
	// The machine may be there for the coordinator's session alone.
	return (await mayWorkOn(own, location.machine, root))
		? { location: await peoplesOwn(location, root), own: true }
		: undefined;
}

/** Whether threads may work on `machine`: what a new session's agents get in the workspace decides. */
export async function mayWorkOn(own: Own, machine: Location["machine"], root: Root): Promise<boolean> {
	const { answers } = await root.get(Gives, { workspace: own.place, callerKey: NEW_AGENTS });
	const found = (await until(answers, () => true, root))[machine];
	return found?.implements === Machine.name && machineAvailable({ kind: "agent", session: own.session }, found);
}

/** `location`, but where a thread's own folder was made from for one in there: that folder goes with its thread. */
export async function peoplesOwn(location: Location, root: Root): Promise<Location> {
	const { machine, folder } = location;
	const { folders } = await root.get(WorkStore, {});
	let after: string | undefined;
	do {
		const page = await folders.standing.page({}, 500, root, after === undefined ? {} : { after });
		const its = page.items.find(
			(row) =>
				row.machine === machine &&
				folder.startsWith(row.folder) &&
				/^([\\/]|$)/.test(folder.slice(row.folder.length)),
		);
		if (its !== undefined) {
			// Cast: a full path as the machine spells it, as git gave it.
			return { machine, folder: appendedPath(its.root, its.inside) as Location["folder"] };
		}
		after = page.next;
	} while (after !== undefined);
	return location;
}

/** Gives a thread that began without a model the one a new thread would have by now. */
export async function giveModel(own: Own, thread: SessionId, root: Root): Promise<void> {
	const held = await agentOf(thread, root);
	if (held === undefined || held.model !== null) return;
	const model = await modelFor(own, root);
	if (model === null) return;
	try {
		await withTicks(held.agent, "configure")?.setModel({ model }, root);
	} catch (error) {
		// Not for this thread: it hears what it is told all the same, and a person can choose one there.
		if (isChordError(error, "forbidden")) return;
		throw error;
	}
	// A worker that runs is told of it by itself: what is sent before would run without a model once more. One that
	// doesn't run reads it as it starts, and reports nothing now.
	const isKnown = async () => {
		const { rows } = await until(held.agent.conversations, () => true, root);
		return rows.find(({ conversation }) => conversation === held.agent.main.value)?.model?.model === model.model;
	};
	for (const end = epochNow() + KNOWN_MS; !(await isKnown()) && epochNow() < end; ) await sleep(KNOWN_MS / 40, root);
}

/**
 * Gives the coordinator's own `session` in `place` a model where it has none: none was offered, or known, as it was made.
 * It is looked for again and again, so nothing here waits long.
 */
export async function giveOwnModel(place: WorkspaceId, session: SessionId, root: Root): Promise<void> {
	if ((await agentOf(session, root))?.model !== null) return;
	const model = await ownModel(place, root, BRIEF_MS);
	const held = await agentOf(session, root);
	// A person may have chosen one meanwhile: that stays.
	if (model === null || held?.model !== null) return;
	const set = async () => void (await withTicks(held.agent, "configure")?.setModel({ model }, root));
	await inTime(set(), root, () => {}, BRIEF_MS);
}
