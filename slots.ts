// What the page keeps of the reader's in a workspace: whether its resolved threads are unfolded, and the thread they
// just closed, where the focus returns; and whether this browser shows them alerts.

import { bool, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { coordinatorPlugin } from "./plugin.ts";

const web = plugin(coordinatorPlugin.name);

/** Whether a workspace's resolved threads show, per workspace, person and device. */
export const ResolvedOpen = web.pageSlot<boolean>("resolved-open", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

/** The thread closed last in a workspace, until its row has the focus. */
export const ClosedThread = web.pageSlot<SessionId | undefined>("closed-thread", { initial: undefined });

/** Whether this browser shows the reader alerts, of all their coordinators. */
export const AlertsHere = web.pageSlot<boolean>("alerts-here", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
