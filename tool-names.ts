// The agents' tools' names, for the tools themselves and the prompts naming them.

import { agentTool } from "@earendil-works/pi-roam/v1";
import { CoordinatorKind } from "./contract.ts";

/** The verbs, the coordinator's and (`note`) a thread's. */
export type Verb = "start" | "tell" | "look" | "answers" | "read" | "message" | "stop" | "resolve" | "queue" | "note";

/** The tool named `verb`, as the agents call it. */
export function toolName(verb: Verb): string {
	return agentTool(CoordinatorKind.name, verb);
}
