// The first report of a session that worked before it became a thread here: moved into the workspace, or with runs that
// ended while the plugin was off. The coordinator hears in short what was done there (`past.ts`) without being woken: a
// report that needs nothing of it (`QuietStore`). It is kept once, by whatever comes first: a sweep, the end of the
// session's next run, or the coordinator giving it work.

import {
	type Ctx,
	type EpochMs,
	NO_TIME,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { openOf } from "./asked.ts";
import type { CoordinatorId } from "./contract.ts";
import { ThreadMessages } from "./own.ts";
import type { Past } from "./past.ts";
import { EXPLORED } from "./prompts.ts";
import { QuietStore } from "./quiet-store.ts";
import type { Question } from "./run.ts";
import { exploredBy, type Known, type Live, rowsOf } from "./standing.ts";
import { type NotedThread, type StoredReport, UNKNOWN } from "./store.ts";
import { lineOf, pastText } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Whether no run of a thread was heard of yet, nor any work given to it, by its row. */
export const isNew = (row: NotedThread | undefined): boolean =>
	row === undefined || (row.touchedAt === NO_TIME && row.taken === UNKNOWN && !row.started);

/** Whether a session did anything yet, as its row in Roam's lists says: nobody's worker is started to see that. */
const hasWorked = ({ summary }: Live) => summary !== null && (summary.answeredAt > NO_TIME || summary.run !== "idle");

/** Keeps the first report of session `live`, of which nothing is known yet, where it did anything. */
export async function keepFirst(known: Known, live: Live, root: Root): Promise<void> {
	const { store, coordinator, turns } = known;
	const { session, touchedAt } = live;
	if (live.private || !hasWorked(live)) return;
	await turns.in(`thread:${coordinator}:${session}`, async () => {
		if (!isNew((await rowsOf(known, [session], root)).get(session))) return;
		const first = await firstReport(coordinator, session, { run: touchedAt, at: touchedAt }, root);
		// Also where there was nothing to tell: it isn't looked at again.
		const asking = (await openOf(first?.questions ?? [], root)).length > 0;
		await store.record({ coordinator, session, touchedAt, asking, reports: [], ...first }, root);
	});
}

/** The first report of a thread, and what its row shows with it (see `firstReport`). */
export type First = {
	readonly reports: Omit<StoredReport, "coordinator" | "session">[];
	readonly line: string;
	/** Those it had asked and nobody had settled: some may be by now. */
	readonly questions: Question[];
};

/**
 * The first report of `session`, numbered `run`, on what was done there before entry `until`; `undefined` where nobody
 * gave it anything to do.
 */
export async function firstReport(
	coordinator: CoordinatorId,
	session: SessionId,
	{ run, at, until }: { readonly run: number; readonly at: EpochMs; readonly until?: number | undefined },
	root: Root,
): Promise<First | undefined> {
	const explored = (await exploredBy([session], root)).size > 0;
	const past = explored ? undefined : await pastOf(session, until, root);
	if (past?.began === null) return undefined;
	// First: it would be told loudly otherwise if this stopped before the report is kept.
	await (await root.get(QuietStore, {})).mark({ coordinator, session, run }, root);
	const text = explored ? EXPLORED : pastText(past);
	const line = explored ? EXPLORED : lineOf(past?.answer?.text ?? "");
	return { reports: [{ run, at, outcome: "joined", text, said: "" }], line, questions: past?.asks ?? [] };
}

/** What was done in `session` before entry `until`; `undefined` where it can't be read now. */
async function pastOf(session: SessionId, until: number | undefined, root: Root): Promise<Past | undefined> {
	try {
		return await (await root.get(ThreadMessages, { session })).past(until === undefined ? {} : { until }, root);
	} catch (error) {
		reportError("coordinator: reading what a session did before", error, root);
		return undefined;
	}
}
