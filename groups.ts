// The overview's groups (`groupThreads`): the threads by what they need from the reader, each thread in one. Pure: the
// sessions as the workspace's children list them to the reader, the Coordinator's notes and the requests they may answer.

import { type EpochMs, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { RowStatus, SessionStatus } from "@earendil-works/pi-roam/v1/web/sessions";
import type { FolderState, PullState, ThreadNote, ThreadPull } from "./contract.ts";

/** The groups, in the order they show. */
export const GROUPS = ["ready", "waiting", "working", "landing", "unread", "idle", "resolved"] as const;

/** A group of threads (see `groupThreads`). */
export type Group = (typeof GROUPS)[number];

/** A session right below the workspace, as the reader sees its row. */
export type ThreadRow = {
	readonly session: SessionId;
	readonly name: string;
	readonly private: boolean;
	readonly touchedAt: EpochMs;
	readonly status: RowStatus;
};

/** A thread as the overview shows it: its row, its mark, its line and the requests waiting for the reader in it. */
export type Thread<R = unknown> = ThreadRow & {
	readonly mark: SessionStatus;
	readonly line: string;
	readonly resolved: boolean;
	/** It waits for an answer, the reader's or someone else's. */
	readonly asking: boolean;
	readonly requests: readonly R[];
	/** Its own folder is being made ready: it hears its task after that. */
	readonly preparing: boolean;
	/** Its last run ended at a usage limit: when it goes on by itself, `NO_TIME` once there is room. */
	readonly goesOnAt: EpochMs | undefined;
	/** It changes no files. */
	readonly readOnly: boolean;
	/** The pull requests of its branch, one of each repository it works in. */
	readonly pulls: readonly ThreadPull[];
};

/** A thread nothing happened in for this long is out of the way, as a resolved one is. */
export const QUIET_MS = 7 * 24 * 60 * 60_000;

/**
 * `rows` by group, each group the last active first: ready for review (its pull request is open), waiting for the reader
 * (an open request they may answer, or it failed, or gave up on its pull request), working (or it goes on by itself
 * after a usage limit), landing (its pull request merges by itself), new to them,
 * idle, and resolved (marked so, or idle for a week without an open pull request). An open request comes before all
 * else, work before being resolved (someone gave it more), being resolved before a failure or news (the coordinator told
 * what came of it in the chat, and its row keeps the mark of an answer not read), and a failure before how its pull
 * request stands: of several the one that needs most.
 */
export function groupThreads<R>(
	rows: readonly ThreadRow[],
	facts: {
		readonly notes: ReadonlyMap<SessionId, ThreadNote>;
		readonly requests: ReadonlyMap<SessionId, readonly R[]>;
		/** How the threads' own folders stand. */
		readonly folders: ReadonlyMap<string, FolderState>;
		readonly pulls: ReadonlyMap<string, readonly ThreadPull[]>;
		/** When those that wait for a usage limit go on, `NO_TIME` for those that wait for room by now. */
		readonly limits: ReadonlyMap<string, EpochMs>;
		/** The threads that only read. */
		readonly readOnly: ReadonlySet<SessionId>;
		readonly markOf: (row: RowStatus) => SessionStatus;
		/** The reader's read mark on a row; `undefined`: never opened. */
		readonly readAt: (row: RowStatus) => number | undefined;
		readonly now: number;
	},
): ReadonlyMap<Group, readonly Thread<R>[]> {
	const groups = new Map<Group, Thread<R>[]>(GROUPS.map((group) => [group, []]));
	for (const row of rows) {
		const note = facts.notes.get(row.session);
		const folder = facts.folders.get(row.session);
		const preparing = folder === "preparing";
		const own = isNew(row.status, facts.readAt) ? "unread" : facts.markOf(row.status);
		// It hears nothing of its work before there is a folder.
		const stands = preparing ? "working" : folder === "failed" && own !== "working" ? "failed" : own;
		const goesOnAt = stands === "working" ? undefined : facts.limits.get(row.session);
		// It needs nothing until then.
		const mark = goesOnAt === undefined ? stands : "idle";
		const resumed = note?.asking === true && mark === "working";
		const thread: Thread<R> = {
			...row,
			mark,
			// At work again after a question: the line still says that it asked, until its next one.
			line: resumed ? "" : (note?.line ?? ""),
			resolved: note?.resolved ?? false,
			asking: note?.asking === true && !resumed,
			requests: facts.requests.get(row.session) ?? NONE,
			preparing,
			goesOnAt,
			readOnly: facts.readOnly.has(row.session),
			pulls: facts.pulls.get(row.session) ?? NONE,
		};
		groups.get(groupOf(thread, facts.now))!.push(thread);
	}
	for (const threads of groups.values()) threads.sort((a, b) => b.touchedAt - a.touchedAt);
	return groups;
}

/** Whether a pause has something to stop: a run in any of `groups`, but a Private session's, which it leaves alone. */
export function isAnyAtWork(groups: ReadonlyMap<Group, readonly ThreadRow[]>): boolean {
	return [...groups.values()].flat().some(({ private: isPrivate, status: { summary } }) => {
		const busy = summary?.busy;
		return !isPrivate && (summary?.run === "busy" || (typeof busy === "number" && busy > 0));
	});
}

const NONE: readonly never[] = [];

/** Where a pull request puts a thread at rest; left out: where it would be without one. */
const PULL_GROUPS: Partial<Record<PullState, Group>> = {
	landing: "landing",
	conflict: "ready",
	failed: "ready",
	changes: "ready",
	running: "ready",
	approved: "ready",
	open: "ready",
};

/** The group of `thread` at `now`. */
function groupOf(thread: Thread, now: number): Group {
	if (thread.requests.length > 0) return "waiting";
	if (thread.mark === "working") return "working";
	if (thread.resolved) return "resolved";
	if (thread.goesOnAt !== undefined) return "working";
	// It tried what it could to have its pull request's checks pass.
	if (thread.mark === "failed" || thread.pulls.some(({ stuck }) => stuck)) return "waiting";
	const groups = thread.pulls.map(({ state }) => PULL_GROUPS[state]);
	// Of several the one that needs most.
	const group = (["ready", "landing"] as const).find((one) => groups.includes(one));
	if (group !== undefined) return group;
	if (!thread.pulls.some(({ state }) => state === "draft") && now - thread.touchedAt > QUIET_MS) return "resolved";
	return thread.mark === "unread" ? "unread" : "idle";
}

/**
 * Whether `row` has an answer in a thread the reader never opened: a session row without a read mark is never unread by
 * itself, but a thread the coordinator started for them is news once it answered.
 */
function isNew(row: RowStatus, readAt: (row: RowStatus) => number | undefined): boolean {
	if (row.attention !== "none" || readAt(row) !== undefined) return false;
	const answered = row.summary?.answeredAt;
	return typeof answered === "number" && answered > NO_TIME;
}
