// The models threads work with. A thread starts on what its workspace has set for new sessions; where nothing is, Roam
// ends each run of it at once. So it takes the coordinator's own then: the one people chose under the chat.

import {
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import type { Own } from "./standing.ts";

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

/** The model to name for a new thread: the coordinator's where the workspace has none set, else `null`, for none. */
export async function modelToName({ place, session }: Own, root: Root): Promise<ModelChoice | null> {
	if ((await nearestDefaults(place, root)).model !== null) return null;
	return (await agentOf(session, root))?.model ?? null;
}

/** Gives a thread that began without a model the one a new thread would have by now. */
export async function giveModel(own: Own, thread: SessionId, root: Root): Promise<void> {
	const held = await agentOf(thread, root);
	if (held === undefined || held.model !== null) return;
	const model = (await nearestDefaults(own.place, root)).model ?? (await agentOf(own.session, root))?.model ?? null;
	if (model !== null) await withTicks(held.agent, "configure")?.setModel({ model }, root);
}
