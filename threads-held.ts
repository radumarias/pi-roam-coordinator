// The threads of a coordinated workspace as the reader sees them (`useThreads`): the sessions right below it but the
// coordinator's own, by group (`groups.ts`), from the workspace's children, the Coordinator's notes and the reader's own
// Inbox.

import type { RequestView } from "@earendil-works/pi-roam/v1";
import { NO_TIME, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { markOf, type RowStatus } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import { type Group, groupThreads, type Thread, type ThreadRow } from "./groups.ts";
import type { NotReady } from "./hold-state.tsx";
import type { CoordinatorHeld } from "./panel.tsx";
import { useWaiting } from "./waiting.ts";

/** The threads by group once there, else how their list stands. */
export type ThreadsHeld =
	| NotReady
	| {
			readonly kind: "ready";
			readonly groups: ReadonlyMap<Group, readonly Thread<RequestView>[]>;
			readonly count: number;
			/** Nothing was said here yet: no thread, and no answer of the coordinator's. */
			readonly fresh: boolean;
	  };

const CHILDREN = ["children"] as const;

/** The threads of `workspace`, whose Coordinator is `held`. */
export function useThreads(workspace: WorkspaceId, held: CoordinatorHeld): ThreadsHeld {
	const hold = useWorkspace(workspace, CHILDREN);
	const requests = useWaiting();
	const { session: own, threads: notes, folders, pulls, readOnly, limits, queue } = held.data;
	return useMemo(() => {
		if (hold.kind !== "ready") return hold;
		const rows = hold.held.data.children.rows.flatMap((row): ThreadRow[] => {
			const session = sessionOf(row.workspace);
			if (row.kind !== SessionWorkspace.name || row.presence.kind !== "present" || session === own) return [];
			const { access, touchedAt } = row.presence;
			return [{ session, name: row.name, private: access.private, touchedAt, status: row.presence }];
		});
		const groups = groupThreads(rows, {
			notes: new Map(notes.rows.map((note): [SessionId, typeof note] => [note.session, note])),
			requests,
			folders: new Map(
				folders.rows.flatMap(({ session, state, beside }) => (beside ? [] : [[session, state] as const])),
			),
			pulls: Map.groupBy(pulls.rows, (pull) => pull.session),
			readOnly: new Set(readOnly),
			limits: new Map(
				limits
					// One that waits for room was told already: it does so only while that is still in the queue.
					.filter(({ session, at }) => at !== NO_TIME || queue.rows.some(({ thread }) => thread === session))
					.map(({ session, at }) => [session, at]),
			),
			markOf,
			readAt,
			now: Date.now(),
		});
		const chat = hold.held.data.children.rows.find((row) => sessionOf(row.workspace) === own)?.presence;
		const quiet =
			chat?.kind === "present" && chat.attention === "none" && (chat.summary?.answeredAt ?? NO_TIME) === NO_TIME;
		return { kind: "ready", groups, count: rows.length, fresh: rows.length === 0 && quiet };
	}, [hold, notes, own, requests, folders, pulls, readOnly, limits, queue]);
}

/** The reader's read mark on a session's row; `undefined`: none stored, never opened. */
function readAt({ marks }: RowStatus): number | undefined {
	// The marks are an open map: the value's type is told by `typeof`.
	const read = marks[ReadAt.name];
	return typeof read === "number" && read > NO_TIME ? read : undefined;
}
