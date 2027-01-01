// A new thread to be, as it is kept until there is one (`Task`): in the queue, as a suggestion or as a schedule's.

import { bool, nul, type obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";

/**
 * A new thread to be: its name, what it hears first, the line it shows until it has one of its own, its model where one
 * was asked for, and whether it changes code.
 */
export const Task = { title: str(), text: str(), line: str(), model: union([ModelChoice, nul()]), code: bool() };

/** A new thread to be (see `Task`). */
export type Task = Static<ReturnType<typeof obj<typeof Task>>>;
