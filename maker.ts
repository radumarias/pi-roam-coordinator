// The plugin as the maker of the sessions it makes: an automated source, which gets no role on them, so who may use a
// thread is the workspace's to say. And as who speaks in them (`authorNamed`).

import type { Source } from "@earendil-works/pi-roam/v1";
import { coordinatorPlugin } from "./plugin.ts";

/** The plugin as a maker. */
export const MAKER: Source = { kind: "plugin", plugin: coordinatorPlugin.name };

/**
 * The plugin as who speaks, under the name its card shows: a report's thread, else the coordinator. Roam keeps a
 * plugin's messages through a Stop, unlike another session's, which it drops on the way.
 */
export function authorNamed(name: string) {
	return { kind: "plugin", plugin: coordinatorPlugin.name, name } as const;
}
