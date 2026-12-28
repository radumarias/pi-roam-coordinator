// What the coordinator may do itself: answer, and read files for that. What people say to it goes into one conversation,
// so work done there blocks them all. Being told so isn't enough for every model: as any agent, it is offered the tools
// that run commands and change files. Those are refused to it, with the tool to call instead. A subagent of its may run
// commands, to look something up; what those change is not looked at.

import { agentTool } from "@earendil-works/pi-roam/v1";
import { toolName } from "./tool-names.ts";

const CHANGING: readonly string[] = ["write", "edit"];

/** Those that type into a shell: Roam exports no name of the terminal tools' kind. */
const RUNNING: readonly string[] = ["bash", ...["open", "send"].map((verb) => agentTool("pi.terminals.tools", verb))];

const NOT_YOU =
	"You are the coordinator: you run no commands and change no files, however small the task. Nothing was done. ";
const HAND_ON = `${NOT_YOU}Hand it to a thread now with ${toolName("start")}, or with ${toolName("tell")} to the one already on it.`;
const HAND_ON_COMMAND =
	`${NOT_YOU}Is it work? Hand it to a thread now with ${toolName("start")}, or with ${toolName("tell")} to the one ` +
	"already on it. Only to look something up? A subagent of yours may, or a thread with `code: false`.";
const NOT_HERE =
	"You help a coordinator, which changes no files, and neither do you. Nothing was done. Answer that a thread must do it.";

/** Why the coordinator's agent, or a subagent of its, may not call tool `name`; `undefined` where it may. */
export function heldBack(name: string, isMain: boolean): string | undefined {
	if (CHANGING.includes(name)) return isMain ? HAND_ON : NOT_HERE;
	return isMain && RUNNING.includes(name) ? HAND_ON_COMMAND : undefined;
}
