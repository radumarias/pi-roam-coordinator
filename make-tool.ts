// The agents' make tool, where a place's switches leave it on: a coordinated workspace, made as the agents right below a
// place where they may make one, so someone can ask for it instead of clicking it.

import {
	agentTool,
	bool,
	type Ctx,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { LocationChoiceInput } from "@earendil-works/pi-roam/v1/sessions";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	MAKER_NOTE,
	makeWorkspaceAsAgents,
	type SessionObjects,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CoordinatedWorkspace, Goal } from "./contract.ts";

/** `make`: a coordinated workspace. `here`: the session's own objects, known once its harness gives parts. */
export function makeTool(here: () => SessionObjects["here"] | undefined) {
	return defineTool({
		name: agentTool(CoordinatedWorkspace.name, "make"),
		description:
			`Makes a project coordinator right below a place (${WORKSPACE_FROM}): people write to it in one conversation and it ` +
			"starts a thread for each piece of work. `goal` what the work is for, in the person's words; `location` where " +
			'its sessions work: `{ kind: "folder", location: { machine, folder } }`, or `{ kind: "scratch", machine }`, a ' +
			"new folder for each (the nearest session defaults' when left out); `model` what it and its threads begin with, " +
			"only when a person asked for one (ids from pi__providers__model_provider__models; when left out the nearest " +
			"session defaults', else the first one offered); `private: true` hides it from people " +
			`above. Answers \`{ workspace }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: WorkspaceId,
			name: str({ min: 1, max: 200 }),
			goal: opt(Goal),
			location: opt(LocationChoiceInput),
			model: opt(ModelChoice),
			private: opt(bool()),
		}),
		structuredOutputSchema: obj({ workspace: WorkspaceId }),
		execute: async ({ workspace, name, ...input }, _api, context) => {
			const at = here();
			if (at === undefined) throw new Error("coordinator: this session isn't ready yet, try again");
			const make = (ctx: Ctx<PiRoamPrincipal>) =>
				makeWorkspaceAsAgents(at, workspace, CoordinatedWorkspace, { name, input }, ctx);
			return answered({ workspace: await chord(make, context) });
		},
	});
}
