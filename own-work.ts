// What the coordinator may do itself: answer, and read files for that. What people say to it goes into one conversation,
// so work done there blocks them all. Being told so isn't enough for every model: as any agent, it is offered the tools
// that run commands and change files. Those are refused to it, with the tool to call instead. A subagent of its blocks
// nobody and may run commands to look something up; what those change is not looked at.

import { toolName } from "./tool-names.ts";

const CHANGING: readonly string[] = ["write", "edit"];

const HAND_ON =
	"You are the coordinator: you run no commands and change no files, however small the task. Nothing was done. Hand it " +
	`to a thread now with ${toolName("start")}, or with ${toolName("tell")} to the one already on it.`;
const NOT_HERE =
	"You help a coordinator, which changes no files, and neither do you. Nothing was done. Answer that a thread must do it.";

/** Why the coordinator's agent, or a subagent of its, may not call tool `name`; `undefined` where it may. */
export function heldBack(name: string, isMain: boolean): string | undefined {
	if (isMain) return name === "bash" || CHANGING.includes(name) ? HAND_ON : undefined;
	return CHANGING.includes(name) ? NOT_HERE : undefined;
}
