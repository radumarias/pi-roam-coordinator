// The maker of the plugin's names: each is `radumarias.coordinator.<short>`. A module of its own that imports nothing of
// the plugin's, so every file declaring a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const coordinatorPlugin = plugin("radumarias.coordinator");

/**
 * The plugin as who speaks, under the name its card shows: a report's thread, else the coordinator. Roam keeps a
 * plugin's messages through a Stop, unlike another session's, which it drops on the way.
 */
export function authorNamed(name: string) {
	return { kind: "plugin", plugin: coordinatorPlugin.name, name } as const;
}
