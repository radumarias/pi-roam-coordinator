// The models threads work with. A thread starts on what its workspace has set for new sessions; where nothing is, Roam
// ends each run of it at once. So it takes the coordinator's own then: the one people chose under the chat.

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
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import type { Own } from "./standing.ts";

/** How long a thread's worker may take to say that it has its model. */
const KNOWN_MS = 2_000;

type Root = Ctx<PiRoamPrincipal>;

/** Session `session`'s agent and the model its main conversation works with, `null` for none. */
async function agentOf(session: SessionId, root: Root) {
	const { list } = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list, () => true, root)).rows;
	const thing = row && idOf(AgentKind, row);
	if (thing === undefined) return undefined;
	const agent = await root.get(AgentKind.contract, { workspace: session, thing });
	const { rows } = await until(agent.settings, () => true, root);
	const chosen = rows.find(({ conversation }) => conversation === agent.main.value)?.model;
	return { agent, model: chosen ?? agent.model.value };
}

/** What a thread works with where nobody named a model: what its workspace has set, else the coordinator's own. */
export async function modelFor({ place, session }: Own, root: Root): Promise<ModelChoice | null> {
	return (await nearestDefaults(place, root)).model ?? (await agentOf(session, root))?.model ?? null;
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
