// The agents' tools' names, for the tools themselves and the prompts naming them.

import { agentTool } from "@earendil-works/pi-roam/v1";
import { CoordinatorKind } from "./contract.ts";

/** The verbs: the coordinator's, a thread's (`note`, `quiet`, and `propose` and `list` of the one asked for a setup), and those of both (`recall`, `remember`, `forget`). */
export type Verb =
	| "start"
	| "tell"
	| "look"
	| "answers"
	| "read"
	| "message"
	| "stop"
	| "resolve"
	| "queue"
	| "schedule"
	| "unschedule"
	| "suggest"
	| "decide"
	| "write"
	| "note"
	| "quiet"
	| "propose"
	| "list"
	| "recall"
	| "remember"
	| "forget";

/** The tool named `verb`, as the agents call it. */
export function toolName(verb: Verb): string {
	return agentTool(CoordinatorKind.name, verb);
}
