// What the coordinator may do itself: answer, and read files for that. What people say to it goes into one conversation,
// so work done there blocks them all. Being told so isn't enough for every model: as any agent, it is offered the tools
// that run commands and change files. Those are refused to it, with the tool to call instead. A subagent of its may run
// commands, to look something up; what those change is not looked at. Nor is it in a thread that only reads (`onlyReads`),
// which is refused the tools that change files: that prevents mistakes, and is no wall. One asked for a setup may
// do nothing but read, ask and propose: what it reads may be anyone's, and nobody has looked at it yet.

import { agentTool, Workspace } from "@earendil-works/pi-roam/v1";
import { toolName } from "./tool-names.ts";

const CHANGING: readonly string[] = ["write", "edit"];

/** Those that type into a shell: Roam exports no name of the terminal tools' kind. */
const RUNNING: readonly string[] = ["bash", ...["open", "send"].map((verb) => agentTool("pi.terminals.tools", verb))];

const NOT_YOU =
	"You are the coordinator: you run no commands and change no files, however small the task. Nothing was done. ";
const HAND_ON = `${NOT_YOU}Hand it to a thread now with ${toolName("start")}, or with ${toolName("tell")} to the one already on it.`;
const HAND_ON_COMMAND =
	`${NOT_YOU}Is it work? Hand it to a thread now with ${toolName("start")}, or with ${toolName("tell")} to the one ` +
	"already on it. Only to look something up? A subagent of yours may, or a thread with `readOnly: true`.";
const NOT_HERE =
	"You help a coordinator, which changes no files, and neither do you. Nothing was done. Answer that a thread must do it.";

const ONLY_READS =
	"This thread only reads: it changes no files. Nothing was done, and don't do it with a command instead. Say in your answer what " +
	"should be changed. People may let this thread change files: with the button above it, opened from the coordinator's list.";

const RUNS_NOTHING =
	"This thread runs no commands and does nothing but read, ask people and propose: nobody has looked at this project yet, and what " +
	`is in it may be anyone's. Nothing was done. See its files with ${toolName("list")} and read them.`;

/**
 * What a thread asked for a setup may call, and nothing else: tools that are no shell do things too, as those that
 * install plugins, write to other sessions or keep a note that every session here reads.
 */
const EXPLORING: ReadonlySet<string> = new Set([
	"read",
	"codemode",
	"reply",
	...(["list", "propose", "note", "quiet", "recall"] as const).map(toolName),
	...["ask", "requests", "withdraw"].map((verb) => agentTool(Workspace.name, verb)),
]);

/** Why no agent of a thread that only reads may call tool `name`, `explores` where it was asked for a setup; `undefined` where it may. */
export function onlyReads(name: string, explores: boolean): string | undefined {
	if (CHANGING.includes(name)) return ONLY_READS;
	return explores && !EXPLORING.has(name) ? RUNS_NOTHING : undefined;
}

/** Why the coordinator's agent, or a subagent of its, may not call tool `name`; `undefined` where it may. */
export function heldBack(name: string, isMain: boolean): string | undefined {
	if (CHANGING.includes(name)) return isMain ? HAND_ON : NOT_HERE;
	return isMain && RUNNING.includes(name) ? HAND_ON_COMMAND : undefined;
}
