// The coordinated workspaces the reader sees anywhere in Pi, the Coordinator of one, and whether they may make one: what the app at home lists
// and what decides its tile. From the reader's own places (`RolePlaces`), which a person who has only one shared
// workspace may hold too: a Selection over Pi takes only people who are in Pi itself.

import {
	idOf,
	mayMake,
	PI_WORKSPACE,
	type RolePlaceRow,
	RolePlaces,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { useHeld, useThings, useWatch, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { CoordinatedWorkspace, CoordinatorKind } from "./contract.ts";

const LIST = ["list"] as const;

const INFO = ["info"] as const;

const EVERYWHERE = {
	under: PI_WORKSPACE,
	kind: CoordinatedWorkspace.name,
	containers: false,
	makes: "",
	activity: true,
} as const;

/** The same without what goes on there. */
const QUIETLY = { ...EVERYWHERE, activity: false } as const;

/** What the workspace of `row` stands in; `undefined` right below Pi, which is no place worth naming. */
export const standsIn = ({ path }: RolePlaceRow): string | undefined =>
	path.length > 2 ? path.at(-2)?.name : undefined;

/** A workspace's own: a coordinated workspace may stand in another, whose Coordinator comes down to it. */
const OWN = { kind: CoordinatorKind, from: "here" } as const;

/** How the reader's coordinated workspaces stand: loading, failed with its words, or there. */
export type Coordinators =
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly rows: readonly RolePlaceRow[] };

/** The coordinated workspaces the reader sees, wherever they are; with their `activity`, each turn there is a change. */
export function useCoordinators(activity = true): Coordinators {
	const hold = useHeld(RolePlaces, activity ? EVERYWHERE : QUIETLY, LIST);
	return useMemo(() => {
		switch (hold.kind) {
			case "loading":
			case "failed":
				return hold;
			// Nowhere in this Pi: nothing to list.
			case "unavailable":
				return { kind: "ready", rows: [] };
			case "ready":
				return { kind: "ready", rows: hold.held.data.list.rows };
		}
	}, [hold]);
}

/** The Coordinator of `workspace` itself, and how the look for it stands. */
export function useOwnCoordinator(workspace: WorkspaceId) {
	const things = useThings(workspace, OWN);
	const rows = things.kind === "ready" ? things.rows : [];
	return { things, coordinator: rows.map((row) => idOf(CoordinatorKind, row)).find((id) => id !== undefined) };
}

/**
 * Pi's own id where the reader may make a coordinated workspace right below it; `undefined` where they may not, and
 * until known. Its id, never `PI_WORKSPACE`: a make form asks for the machines there by it.
 */
export function usePiToMakeIn(): WorkspaceId | undefined {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const makes = useWatch(pi.kind === "ready" ? pi.held.can.present?.makes : undefined);
	if (pi.kind !== "ready" || makes === undefined || !mayMake(makes, CoordinatedWorkspace)) return undefined;
	return pi.held.data.info.workspace;
}
