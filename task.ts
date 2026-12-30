// A new thread to be, as it is kept until there is one (`Task`): in the queue, as a suggestion or as a schedule's.

import { arr, bool, nul, type obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";

/**
 * A new thread to be: its name, what it hears first, the line it shows until it has one of its own, its model where one
 * was asked for, whether it changes code, and the names of the repositories it works in (none: the workspace's own).
 */
export const Task = {
	title: str(),
	text: str(),
	line: str(),
	model: union([ModelChoice, nul()]),
	code: bool(),
	repositories: arr(str()),
};

/** A new thread to be (see `Task`). */
export type Task = Static<ReturnType<typeof obj<typeof Task>>>;
