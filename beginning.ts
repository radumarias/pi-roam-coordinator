// What a thread begins with where its workspace has nothing set for new sessions: the coordinator's own. Without a model
// Roam ends each run of it at once. Without a folder each session gets an empty one of its own, so what a thread made
// was not where people, the coordinator or the next thread look for it.

import {
	type Ctx,
	epochNow,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sleep,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Gives, NEW_AGENTS } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import type { Own } from "./standing.ts";

/** How long a thread's worker may take to say that it has its model. */
const KNOWN_MS = 2_000;

type Root = Ctx<PiRoamPrincipal>;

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

/** What a thread works with where nobody named a model: what its workspace has set, else the coordinator's own. */
export async function modelFor({ place, session }: Own, root: Root): Promise<ModelChoice | null> {
	return (await nearestDefaults(place, root)).model ?? (await agentOf(session, root))?.model ?? null;
}

/**
 * The folder threads work in, or have theirs made from where it is in a repository: what their workspace has set, else
 * where the coordinator itself works (`own`), on a machine the workspace's agents may use. None where each session gets
 * an empty one of its own.
 */
export async function workPlace(
	{ place, session }: Own,
	root: Root,
): Promise<{ readonly location: Location; readonly own: boolean } | undefined> {
	const { location: set } = await nearestDefaults(place, root);
	// New folders may be what people chose.
	if (set !== null) return set.kind === "folder" ? { location: set.location, own: false } : undefined;
	const location = session === "" ? null : ((await agentOf(session, root))?.location ?? null);
	if (location === null) return undefined;
	// The machine may be there for the coordinator's session alone: what a new session's agents get here decides.
	const { answers } = await root.get(Gives, { workspace: place, callerKey: NEW_AGENTS });
	const machine = (await until(answers, () => true, root))[location.machine];
	const may = machine?.implements === Machine.name && machineAvailable({ kind: "agent", session }, machine);
	return may ? { location, own: true } : undefined;
}

/** Gives a thread that began without a model the one a new thread would have by now. */
export async function giveModel(own: Own, thread: SessionId, root: Root): Promise<void> {
	const held = await agentOf(thread, root);
	if (held === undefined || held.model !== null) return;
	const model = await modelFor(own, root);
	if (model === null) return;
	await withTicks(held.agent, "configure")?.setModel({ model }, root);
	// A worker that runs is told of it by itself: what is sent before would run without a model once more. One that
	// doesn't run reads it as it starts, and reports nothing now.
	const isKnown = async () => {
		const { rows } = await until(held.agent.conversations, () => true, root);
		return rows.find(({ conversation }) => conversation === held.agent.main.value)?.model?.model === model.model;
	};
	for (const end = epochNow() + KNOWN_MS; !(await isKnown()) && epochNow() < end; ) await sleep(KNOWN_MS / 40, root);
}
