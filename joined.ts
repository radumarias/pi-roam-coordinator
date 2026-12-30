// The first report of a session that worked before it became a thread here: moved into the workspace, or with runs that
// ended while the plugin was off. The coordinator hears in short what was done there (`past.ts`) without being woken: a
// report that needs nothing of it (`QuietStore`). It is kept once, by whatever comes first: a sweep, the end of the
// session's next run, or the coordinator giving it work.

import {
	type Ctx,
	epochNow,
	NO_TIME,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { openOf } from "./asked.ts";
import type { CoordinatorId } from "./contract.ts";
import { JoinedStore } from "./joined-store.ts";
import { ThreadMessages } from "./own.ts";
import type { Past } from "./past.ts";
import { EXPLORED } from "./prompts.ts";
import { QuietStore } from "./quiet-store.ts";
import type { Question } from "./run.ts";
import { activityOf, exploredBy, isBusy, type Known, type Live, rowsOf } from "./standing.ts";
import { type NewReport, type NotedThread, UNKNOWN } from "./store.ts";
import { lineOf, pastText } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Whether no run of a thread was heard of yet, nor any work given to it, by its row. */
export const isNew = (row: NotedThread | undefined): boolean =>
	row === undefined || (row.touchedAt === NO_TIME && row.taken === UNKNOWN && !row.started);

/** Whether a session did anything yet, as its row in Roam's lists says: nobody's worker is started to see that. */
export const hasWorked = ({ summary }: Live) =>
	summary !== null && (summary.answeredAt > NO_TIME || summary.run !== "idle");

/** How many sweeps try a session that can't be read, before the coordinator hears no more than that. */
export const SWEEPS_MAX = 5;

/**
 * Keeps the first report of session `live`, of which nothing is known yet, where it did anything and rests since; whether
 * that was read. `unread`: how often each couldn't be: such a one is left to the next sweep, up to `SWEEPS_MAX` times.
 */
export async function keepFirst(
	known: Known,
	live: Live,
	root: Root,
	unread?: Map<SessionId, number>,
): Promise<boolean> {
	const { store, coordinator, turns } = known;
	const { session, touchedAt } = live;
	if (live.private || !hasWorked(live)) return false;
	/** Whether it does nothing since `live`: what it does is told at that run's end, and this with it. */
	const rests = async () => {
		const now = await activityOf(session, root);
		return now !== undefined && !isBusy(now) && now.touchedAt === touchedAt;
	};
	return turns.in(`thread:${coordinator}:${session}`, async () => {
		const lookedAt = epochNow();
		if (!(await rests())) return false;
		const row = (await rowsOf(known, [session], root)).get(session);
		if (!isNew(row)) return false;
		const thread = { coordinator, session };
		const explored = (await exploredBy([session], root)).size > 0;
		const past = await pastOf(session, { explored }, root);
		const tries = (unread?.get(session) ?? 0) + 1;
		if (past === "unread" && unread !== undefined && tries < SWEEPS_MAX) {
			unread.set(session, tries);
			return true;
		}
		unread?.delete(session);
		// A run that began as this was read isn't of before.
		if (!(await rests())) return true;
		const first = await firstReport(thread, { run: touchedAt, at: touchedAt }, past, root);
		// Also where there was nothing to tell: it isn't looked at again.
		const { reports = [], questions = [], line = "", last = UNKNOWN } = first ?? {};
		const asking = (await openOf(questions, root)).length > 0;
		// Up to the look, not to what Roam's row says: that leaves out the steps of a run that was stopped.
		const seen = { touchedAt: lookedAt, taken: last, questions, asking, line: row?.line || line };
		await store.record({ ...thread, ...seen, reports }, root);
		return true;
	});
}

/** The first report of a thread, and what its row shows with it (see `firstReport`). */
export type First = {
	readonly reports: NewReport[];
	readonly line: string;
	/** Those it had asked and nobody had settled: some may be by now. */
	readonly questions: Question[];
	/** The last entry it tells of. */
	readonly last: number;
};

/** What was done in a session: of one asked for a setup (`explored`) nothing is told, and one may be `unread`. */
type Told = Past | "explored" | "unread" | null;

/** The first report of `thread`, numbered `run`, from `past`; `undefined` where nobody gave it anything to do. */
export async function firstReport(
	thread: { readonly coordinator: CoordinatorId; readonly session: SessionId },
	named: Pick<NewReport, "run" | "at">,
	past: Told,
	root: Root,
): Promise<First | undefined> {
	if (past === null) return undefined;
	// First: it would be told loudly otherwise if this stopped before the report is kept.
	await (await root.get(QuietStore, {})).mark({ ...thread, run: named.run }, root);
	const empty = { line: "", questions: [], last: UNKNOWN };
	// As any answer of its is told.
	if (past === "explored")
		return { ...empty, reports: [{ ...named, outcome: "answered", text: EXPLORED, said: "" }], line: EXPLORED };
	const known = past === "unread" ? undefined : past;
	const reports: NewReport[] = [{ ...named, outcome: "joined", text: pastText(known), said: "" }];
	if (known === undefined) return { ...empty, reports };
	return { reports, line: lineOf(known.answer?.text ?? ""), questions: known.asks, last: known.last };
}

/** How often a session's worker is asked, which may be starting just then or be one that ends, and how long after. */
const TRIES_MAX = 3;
const AGAIN_MS = 1_500;

/** What was done in `session` before entry `until`, all of it when left out (see `readPast`, `Told`). */
export async function pastOf(
	session: SessionId,
	{ explored, until }: { readonly explored: boolean; readonly until?: number },
	root: Root,
): Promise<Told> {
	if (explored) return "explored";
	for (let tries = 1; ; tries += 1)
		try {
			return await (await root.get(ThreadMessages, { session })).past(until === undefined ? {} : { until }, root);
		} catch (error) {
			if (tries < TRIES_MAX) {
				await sleep(AGAIN_MS, root);
				continue;
			}
			reportError("coordinator: reading what a session did before", error, root);
			return "unread";
		}
}

/**
 * Has a Coordinator that never heard of what sessions did before pass over those of `live` that rest here since before
 * `longPast`: a version that didn't tell it left them, and nobody just moved them in. The others it hears of. Whether
 * this was that first time.
 */
export async function passOver(known: Known, live: readonly Live[], longPast: number, root: Root): Promise<boolean> {
	const { store, coordinator, turns } = known;
	const hearing = await root.get(JoinedStore, {});
	if (await hearing.hears({ coordinator }, root)) return false;
	const lookedAt = epochNow();
	// One that still seems busy after so long lost its worker.
	for (const { session } of live.filter(({ touchedAt }) => touchedAt < longPast))
		await turns.in(`thread:${coordinator}:${session}`, async () => {
			if (!isNew((await rowsOf(known, [session], root)).get(session))) return;
			await store.setThread({ coordinator, session, touchedAt: lookedAt }, root);
		});
	// Last: should this stop in between, the next sweep begins again.
	await hearing.begin({ coordinator }, root);
	return true;
}
