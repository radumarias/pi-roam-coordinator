// The app's piece of the address (`appRoute`) and what a coordinated workspace shows beside its chat for an address
// (`shownAt`): one of the panel's tabs, a thread, a new thread's start, or whatever else the address names (a document,
// a place below). Every one is a link and a step of the browser's Back.

import { lastName, type SessionId, segmentsPath, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { RouteShape, Target, ViewRoute } from "@earendil-works/pi-roam/v1/web";
import type { ProjectFile } from "./contract.ts";

/**
 * The app's piece: none is the workspace itself (its chat, on a desktop beside its threads), `~threads` and `~context`
 * the panel's tabs (on a phone each a screen), `~new` the start of a thread, `~settings` the Settings face of what the
 * address names, `~file` and `~folder` a file or folder as its pane names it, by its machine and path. A thread has no piece: its address is its session's own, which opens for a guest of it alone too.
 */
export type AppRoute =
	| { readonly kind: "chat" }
	| { readonly kind: "threads" }
	| { readonly kind: "context" }
	| { readonly kind: "new" }
	| { readonly kind: "settings" }
	| FileRoute;

/** A file, or a folder with what is in it; `spot` is the pane's own piece: its machine and its path, a segment each. */
export type FileRoute = { readonly kind: "file" | "folder"; readonly spot: readonly string[] };

/** The app's route, as its parts get it. */
export type Route = ViewRoute<AppRoute>;

/** The workspace itself. */
export const CHAT: AppRoute = { kind: "chat" };

/** The piece showing the focus's Settings face (`appView`'s `settingsPiece`). */
export const SETTINGS: AppRoute = { kind: "settings" };

export const appRoute: RouteShape<AppRoute> = {
	parse: (segments) => {
		const [first, ...spot] = segments;
		switch (first) {
			case "~threads":
			case "~context":
			case "~new":
			case "~settings":
				return segments.length === 1 ? { value: { kind: KINDS[first] }, inner: [] } : undefined;
			case "~file":
				return spot.length === 0 ? undefined : { value: { kind: "file", spot }, inner: [] };
			case "~folder":
				return { value: { kind: "folder", spot }, inner: [] };
			default:
				return { value: CHAT, inner: segments };
		}
	},
	format: (value) => (value.kind === "chat" ? [] : [`~${value.kind}`, ...("spot" in value ? value.spot : [])]),
};

const KINDS = { "~threads": "threads", "~context": "context", "~new": "new", "~settings": "settings" } as const;

/** What a coordinated workspace shows beside its chat. */
export type Shown =
	| { readonly kind: "chat" }
	| { readonly kind: "threads" }
	| { readonly kind: "context" }
	| { readonly kind: "new" }
	| FileRoute
	| { readonly kind: "thread"; readonly session: SessionId }
	| { readonly kind: "target"; readonly target: Extract<Target, { readonly kind: "workspace" | "thing" }> };

/** What the address names besides its piece: the workspace itself, one of its sessions, a thing, or a place below. */
export type Focus =
	| { readonly kind: "here" }
	| { readonly kind: "session"; readonly session: SessionId }
	| { readonly kind: "thing"; readonly workspace: WorkspaceId; readonly thing: ThingId }
	| { readonly kind: "place"; readonly workspace: WorkspaceId };

/** What shows for `route` and `focus`, `own` the coordinator's own session. */
export function shownAt(route: AppRoute, focus: Focus, own: SessionId | null): Shown {
	switch (focus.kind) {
		case "thing":
			return { kind: "target", target: focus };
		case "place":
			return { kind: "target", target: { kind: "workspace", workspace: focus.workspace } };
		case "session":
			return focus.session === own ? CHAT_SHOWN : { kind: "thread", session: focus.session };
		case "here":
			// The Settings face is drawn before this is asked.
			return route.kind === "settings" ? CHAT_SHOWN : route;
	}
}

const CHAT_SHOWN: Shown = { kind: "chat" };

/** What the bar over an opened file calls it: as people do, else by its own name. */
export function nameAt(files: readonly ProjectFile[], spot: readonly string[]): string {
	// A folder's pane names the conversation first, by a number, once someone moved in it.
	const [machine, ...names] = /^\d+$/.test(spot[0] ?? "") ? spot.slice(1) : spot;
	const path = segmentsPath(names) ?? "";
	const known = files.find((file) => file.machine === machine && file.path === path);
	return known?.name ?? (lastName(path) || path);
}
