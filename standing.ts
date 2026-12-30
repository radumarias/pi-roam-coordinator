// How a coordinated workspace stands, as the server sees it: its Coordinator's row (`ownOf`), the sessions right below
// it (`sessionsAt`), where one session is (`placed`), and which threads work (`standing`). A session someone made
// Private is no thread: it is marked here, and everyone who tells the coordinator anything leaves it out.

import {
	type Ctx,
	type EpochMs,
	epochNow,
	invalid,
	isChordError,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	sleep,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AdviceStore } from "./advice-store.ts";
import type { CoordinatorId } from "./contract.ts";
import { FollowStore } from "./follow-store.ts";
import { LimitStore } from "./limit-store.ts";
import { PauseStore } from "./pause-store.ts";
import { PullStore } from "./pull-store.ts";
import { ReadOnlyStore } from "./read-only-store.ts";
import { SpendStore } from "./spend-store.ts";
import type { CoordinatorStore, NotedThread, StoredCoordinator } from "./store.ts";
import type { Turns } from "./turns.ts";
import { firstOf, WorkStore } from "./work-store.ts";

/** A Coordinator as the server knows it: its id, the store it is kept in, and the turns its work takes. */
export type Known = {
	readonly store: Reference<typeof CoordinatorStore>;
	readonly coordinator: CoordinatorId;
	readonly turns: Turns;
};

/** A Coordinator's row, its session `""` while that is being made. */
export type Own = Omit<StoredCoordinator, "session"> & { readonly session: SessionId };

/** The row of a Coordinator; none once it was deleted. */
export async function coordinatorRow(
	{ store, coordinator }: Pick<Known, "store" | "coordinator">,
	root: Ctx<PiRoamPrincipal>,
) {
	const row = (await store.coordinators.one.page({ coordinator }, 1, root)).items[0];
	// Cast: a session's id, or `""`, which no session has.
	return row && ({ ...row, session: row.session as SessionId } satisfies Own);
}

/** The row of `known`, which is there. */
export async function ownOf(known: Known, root: Ctx<PiRoamPrincipal>): Promise<Own> {
	const row = await coordinatorRow(known, root);
	if (row === undefined) throw invalid("args", `coordinator: no coordinator ${known.coordinator}`);
	return row;
}

/** Where a workspace is, its name and whether it is Private; `undefined` when it is archived or gone. */
export async function placed(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	try {
		const info = (await root.get(Workspace, { workspace })).info.value;
		return { parent: info.parent, name: info.name, private: info.present && info.private };
	} catch (error) {
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	}
}

/** What `session` is called, where everyone in the workspace of `own` may see it now; `undefined` for any other. */
export async function namedAt({ place }: Own, session: SessionId, root: Ctx<PiRoamPrincipal>) {
	const at = await placed(session, root);
	return at === undefined || at.private || at.parent !== place ? undefined : at.name;
}

/** Whether the coordinator's own session is where it belongs, right below its workspace: only then is it told anything. */
export async function isHome({ place, session }: Own, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return session !== "" && (await placed(session, root))?.parent === place;
}

/** A session right below the workspace: its name, whether it is Private, its run and when something was last said. */
export type Live = {
	readonly session: SessionId;
	readonly name: string;
	readonly private: boolean;
	readonly summary: SessionSummary | null;
	readonly touchedAt: EpochMs;
};

/** The sessions right below the workspace, but the coordinator's own. */
export async function sessionsAt(
	{ place, session: own }: Pick<Own, "place" | "session">,
	root: Ctx<PiRoamPrincipal>,
): Promise<readonly Live[]> {
	const children = await (await root.get(Workspace, { workspace: place })).children.watch(root);
	const { rows } = children.value;
	await children.stop();
	return rows.flatMap((row): Live[] => {
		if (row.kind !== SessionWorkspace.name || row.presence.kind !== "present") return [];
		const session = sessionOf(row.workspace);
		if (session === own) return [];
		const { access, touchedAt } = row.presence;
		// Cast: the things layer checks a session's summary against its kind's in use, `SessionSummary`.
		const summary = row.presence.summary as SessionSummary | null;
		return [{ session, name: row.name, private: access.private, summary, touchedAt }];
	});
}

/** What `live` does by now, and when something was last said there; `undefined` where it isn't in reach any more. */
export async function liveNow(live: Live, root: Ctx<PiRoamPrincipal>): Promise<Live | undefined> {
	try {
		const { activity } = await root.get(Workspace, { workspace: live.session });
		if (activity === undefined) return undefined;
		const now = await activity.watch(root);
		const { touchedAt, summary } = now.value;
		await now.stop();
		// Cast: as in `sessionsAt`.
		return { ...live, touchedAt, summary: summary as SessionSummary | null };
	} catch (error) {
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	}
}

/** Whether a session does something now, its main agent or a subagent. */
export function isBusy({ summary }: Live): boolean {
	return summary !== null && (summary.run === "busy" || summary.busy > 0);
}

/** How many sessions' rows one read asks for. */
const ROWS = 200;

/** The rows kept of `sessions`, asked by their ids: however many rows there are of others. */
export async function rowsOf(
	{ store, coordinator }: Known,
	sessions: readonly SessionId[],
	root: Ctx<PiRoamPrincipal>,
): Promise<ReadonlyMap<string, NotedThread>> {
	return bySession(sessions, (some) => store.threads.of.page({ coordinator, sessions: some }, ROWS, root));
}

/** What `read` gives of `sessions`, one row of each at most, by session. */
async function bySession<T extends { readonly session: string }>(
	sessions: readonly SessionId[],
	read: (sessions: SessionId[]) => Promise<{ readonly items: readonly T[] }>,
): Promise<ReadonlyMap<string, T>> {
	const found = new Map<string, T>();
	for (let from = 0; from < sessions.length; from += ROWS)
		for (const row of (await read(sessions.slice(from, from + ROWS))).items) found.set(row.session, row);
	return found;
}

/** What `read` gives of `sessions`, however many rows each has, by session. */
async function allBySession<T extends { readonly session: string }>(
	sessions: readonly SessionId[],
	read: (
		sessions: SessionId[],
		from: { after?: string },
	) => Promise<{ readonly items: readonly T[]; readonly next?: string }>,
): Promise<ReadonlyMap<string, readonly T[]>> {
	const rows: T[] = [];
	for (let from = 0; from < sessions.length; from += ROWS) {
		const some = sessions.slice(from, from + ROWS);
		let after: string | undefined;
		do {
			const page = await read(some, after === undefined ? {} : { after });
			rows.push(...page.items);
			after = page.next;
		} while (after !== undefined);
	}
	return Map.groupBy(rows, (row) => row.session as string);
}

/** The own folders of threads `sessions`, by thread: of several the one it works in first. */
export async function foldersOf(sessions: readonly SessionId[], root: Ctx<PiRoamPrincipal>) {
	const { folders } = await root.get(WorkStore, {});
	return allBySession(sessions, (some, from) => folders.ofSessions.page({ sessions: some }, ROWS, root, from));
}

/** The pull requests of threads `sessions`, by thread: one of each repository it works in. */
export async function pullsOf(sessions: readonly SessionId[], root: Ctx<PiRoamPrincipal>) {
	const { pulls } = await root.get(PullStore, {});
	return allBySession(sessions, (some, from) => pulls.ofSessions.page({ sessions: some }, ROWS, root, from));
}

/** What threads `sessions` were told of their pull requests, by thread. */
export async function followsOf(sessions: readonly SessionId[], root: Ctx<PiRoamPrincipal>) {
	const { follows } = await root.get(FollowStore, {});
	return allBySession(sessions, (some, from) => follows.ofSessions.page({ sessions: some }, ROWS, root, from));
}

/** Those of `sessions` that were asked for a setup, wherever they are by now, by session (`advice.ts`). */
export async function exploredBy(sessions: readonly SessionId[], root: Ctx<PiRoamPrincipal>) {
	const { explorers } = await root.get(AdviceStore, {});
	return bySession(sessions, (some) => explorers.ofSessions.page({ sessions: some }, ROWS, root));
}

/** Those of `sessions` that go on by themselves after a usage limit, by session. */
export async function limitsOf(sessions: readonly SessionId[], root: Ctx<PiRoamPrincipal>) {
	const { rows } = await root.get(LimitStore, {});
	return bySession(sessions, (some) => rows.ofSessions.page({ sessions: some }, ROWS, root));
}

/** The Coordinator of workspace `place`; `undefined` where it has none. */
export async function coordinatorAt(
	{ store }: Pick<Known, "store">,
	place: WorkspaceId | null,
	root: Ctx<PiRoamPrincipal>,
) {
	return (await store.coordinators.all.page({}, 1_000, root)).items.find((one) => one.place === place);
}

/** Those of threads `sessions` that only read for `coordinator`, by thread. */
export async function readOnlyOf(
	coordinator: CoordinatorId,
	sessions: readonly SessionId[],
	root: Ctx<PiRoamPrincipal>,
) {
	const { marks } = await root.get(ReadOnlyStore, {});
	return bySession(sessions, (some) => marks.ofSessions.page({ coordinator, sessions: some }, ROWS, root));
}

/** What those of `sessions` spent for `coordinator` that are counted, by session. */
export async function spendOf(coordinator: CoordinatorId, sessions: readonly SessionId[], root: Ctx<PiRoamPrincipal>) {
	const { spend } = await root.get(SpendStore, {});
	return bySession(sessions, (some) => spend.ofSessions.page({ coordinator, sessions: some }, ROWS, root));
}

/** Whether all work of `coordinator` is paused. */
export async function isPaused(coordinator: CoordinatorId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const { pauses } = await root.get(PauseStore, {});
	return (await pauses.of.page({ coordinator }, 1, root)).items.length > 0;
}

/** How long a session is waited for that isn't shown idle yet: its run's end is known a moment before. */
const SETTLE_MS = 5_000;

/** Tries `act` until it says that a session's last run is seen to, for a moment; whether it said so. */
export async function settles(act: () => Promise<boolean>, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const until = epochNow() + SETTLE_MS;
	while (!(await act())) {
		if (epochNow() >= until) return false;
		await sleep(SETTLE_MS / 10, root);
	}
	return true;
}

/** How long work given counts as under way before the thread's session says it works. */
const GIVEN_MS = 60_000;

/** How a workspace's threads stand (see `standing`). */
export type Standing = Awaited<ReturnType<typeof standing>>;

/**
 * The threads now, the rows on them, their own folders and which sessions count as working: a run under way, a
 * subagent's too, work just given, or work that waits for its folder. A Private session is no thread; one counts only if
 * the coordinator started it: it knows of that one, and
 * making threads Private mustn't lift the limit. Of any other it would only learn, by being refused, that it is there.
 * And when those that wait for a usage limit go on (`NO_TIME`: they were told to), and whether all work is paused.
 */
export async function standing(known: Known, own: Own, root: Ctx<PiRoamPrincipal>) {
	const live = await sessionsAt(own, root);
	const sessions = live.map(({ session }) => session);
	const { coordinator } = known;
	const [rows, folders, limited, paused] = await Promise.all([
		rowsOf(known, sessions, root),
		foldersOf(sessions, root),
		limitsOf(sessions, root),
		isPaused(coordinator, root),
	]);
	const since = epochNow() - GIVEN_MS;
	const isResolved = ({ session }: Live) => rows.get(session)?.resolved === true;
	const waits = (one: Live) => {
		const folder = firstOf(folders.get(one.session));
		// Ready, it is told its work, unless someone made it Private, resolved it or paused all work meanwhile.
		const isTold = !one.private && !isResolved(one) && !paused;
		return folder?.due === true && (folder.state === "preparing" || (folder.state === "ready" && isTold));
	};
	const works = (one: Live) =>
		isBusy(one) || (!isResolved(one) && (rows.get(one.session)?.givenAt ?? NO_TIME) > since) || waits(one);
	const counts = (one: Live) => !one.private || rows.get(one.session)?.started === true;
	const working = new Set(live.filter((one) => counts(one) && works(one)).map(({ session }) => session));
	const goesOn = new Map([...limited].map(([session, { at }]) => [session, at]));
	return { threads: live.filter((one) => !one.private), rows, folders, working, goesOn, isPaused: paused };
}
