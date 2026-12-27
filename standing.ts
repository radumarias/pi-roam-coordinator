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
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { CoordinatorId } from "./contract.ts";
import { PullStore, type StoredPull } from "./pull-store.ts";
import type { CoordinatorStore, NotedThread, StoredCoordinator } from "./store.ts";
import type { Turns } from "./turns.ts";
import { type StoredFolder, WorkStore } from "./work-store.ts";

/** A Coordinator as the server knows it: its id, the store it is kept in, and the turns its work takes. */
export type Known = {
	readonly store: Reference<typeof CoordinatorStore>;
	readonly coordinator: CoordinatorId;
	readonly turns: Turns;
};

/** A Coordinator's row, its session `""` while that is being made. */
export type Own = Omit<StoredCoordinator, "session"> & { readonly session: SessionId };

/** The row of `known`. */
export async function ownOf({ store, coordinator }: Known, root: Ctx<PiRoamPrincipal>): Promise<Own> {
	const row = (await store.coordinators.one.page({ coordinator }, 1, root)).items[0];
	if (row === undefined) throw invalid("args", `coordinator: no coordinator ${coordinator}`);
	// Cast: a session's id, or `""`, which no session has.
	return { ...row, session: row.session as SessionId };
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
export async function sessionsAt({ place, session: own }: Own, root: Ctx<PiRoamPrincipal>): Promise<readonly Live[]> {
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
): Promise<ReadonlyMap<SessionId, NotedThread>> {
	const rows = new Map<SessionId, NotedThread>();
	for (let from = 0; from < sessions.length; from += ROWS) {
		const args = { coordinator, sessions: sessions.slice(from, from + ROWS) };
		for (const row of (await store.threads.of.page(args, ROWS, root)).items) rows.set(row.session, row);
	}
	return rows;
}

/** The own folders of threads `sessions`, by thread. */
async function foldersOf(
	sessions: readonly SessionId[],
	root: Ctx<PiRoamPrincipal>,
): Promise<ReadonlyMap<string, StoredFolder>> {
	const { folders } = await root.get(WorkStore, {});
	const found = new Map<string, StoredFolder>();
	for (let from = 0; from < sessions.length; from += ROWS) {
		const args = { sessions: sessions.slice(from, from + ROWS) };
		for (const folder of (await folders.of.page(args, ROWS, root)).items) found.set(folder.session, folder);
	}
	return found;
}

/** The pull requests of threads `sessions`, by thread. */
export async function pullsOf(
	sessions: readonly SessionId[],
	root: Ctx<PiRoamPrincipal>,
): Promise<ReadonlyMap<string, StoredPull>> {
	const { pulls } = await root.get(PullStore, {});
	const found = new Map<string, StoredPull>();
	for (let from = 0; from < sessions.length; from += ROWS) {
		const args = { sessions: sessions.slice(from, from + ROWS) };
		for (const pull of (await pulls.ofSessions.page(args, ROWS, root)).items) found.set(pull.session, pull);
	}
	return found;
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
 */
export async function standing(known: Known, own: Own, root: Ctx<PiRoamPrincipal>) {
	const live = await sessionsAt(own, root);
	const sessions = live.map(({ session }) => session);
	const [rows, folders] = await Promise.all([rowsOf(known, sessions, root), foldersOf(sessions, root)]);
	const since = epochNow() - GIVEN_MS;
	const isResolved = ({ session }: Live) => rows.get(session)?.resolved === true;
	const waits = (one: Live) => {
		const folder = folders.get(one.session);
		// Ready, it is told its work, unless someone made it Private or resolved it meanwhile.
		const isTold = !one.private && !isResolved(one);
		return folder?.due === true && (folder.state === "preparing" || (folder.state === "ready" && isTold));
	};
	const works = (one: Live) =>
		isBusy(one) || (!isResolved(one) && (rows.get(one.session)?.givenAt ?? NO_TIME) > since) || waits(one);
	const counts = (one: Live) => !one.private || rows.get(one.session)?.started === true;
	const working = new Set(live.filter((one) => counts(one) && works(one)).map(({ session }) => session));
	return { threads: live.filter((one) => !one.private), rows, folders, working };
}
