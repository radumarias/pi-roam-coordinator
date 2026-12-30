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

/**
 * Keeps the first report of session `live`, of which nothing is known yet, where it did anything and rests since; whether
 * that was read.
 */
export async function keepFirst(known: Known, live: Live, root: Root): Promise<boolean> {
	const { store, coordinator, turns } = known;
	const { session, touchedAt } = live;
	if (live.private || !hasWorked(live)) return false;
	return turns.in(`thread:${coordinator}:${session}`, async () => {
		const lookedAt = epochNow();
		const now = await activityOf(session, root);
		// What it does since is told at its run's end, and this with it.
		if (now === undefined || isBusy(now) || now.touchedAt !== touchedAt) return false;
		if (!isNew((await rowsOf(known, [session], root)).get(session))) return false;
		const thread = { coordinator, session };
		const explored = (await exploredBy([session], root)).size > 0;
		const first = await firstReport(thread, { run: touchedAt, at: touchedAt, explored }, root);
		// Also where there was nothing to tell: it isn't looked at again.
		const asking = (await openOf(first?.questions ?? [], root)).length > 0;
		// Up to the look, not to what Roam's row says: that leaves out the steps of a run that was stopped.
		await store.record({ ...thread, touchedAt: lookedAt, asking, reports: [], ...first }, root);
		return true;
	});
}

/** The first report of a thread, and what its row shows with it (see `firstReport`). */
export type First = {
	readonly reports: NewReport[];
	readonly line: string;
	/** Those it had asked and nobody had settled: some may be by now. */
	readonly questions: Question[];
};

/**
 * The first report of `thread`, numbered `run`, on what was done there before entry `until`, of one asked for a setup
 * (`explored`) only that something was; `undefined` where nobody gave it anything to do.
 */
export async function firstReport(
	thread: { readonly coordinator: CoordinatorId; readonly session: SessionId },
	{
		run,
		at,
		until,
		explored,
	}: Pick<NewReport, "run" | "at"> & {
		readonly until?: number;
		readonly explored: boolean;
	},
	root: Root,
): Promise<First | undefined> {
	const past = explored ? undefined : await pastOf(thread.session, until, root);
	if (past === null) return undefined;
	// First: it would be told loudly otherwise if this stopped before the report is kept.
	await (await root.get(QuietStore, {})).mark({ ...thread, run }, root);
	const text = explored ? EXPLORED : pastText(past);
	const line = explored ? EXPLORED : lineOf(past?.answer?.text ?? "");
	return { reports: [{ run, at, outcome: "joined", text, said: "" }], line, questions: past?.asks ?? [] };
}

/** How often a session's worker is asked, which may be starting just then or be one that ends, and how long after. */
const TRIES_MAX = 3;
const AGAIN_MS = 1_500;

/** What was done in `session` before entry `until` (see `readPast`); `undefined` where it can't be read. */
async function pastOf(session: SessionId, until: number | undefined, root: Root): Promise<Past | null | undefined> {
	for (let tries = 1; ; tries += 1)
		try {
			return await (await root.get(ThreadMessages, { session })).past(until === undefined ? {} : { until }, root);
		} catch (error) {
			if (tries < TRIES_MAX) {
				await sleep(AGAIN_MS, root);
				continue;
			}
			reportError("coordinator: reading what a session did before", error, root);
			return undefined;
		}
}

/**
 * Has a Coordinator that never heard of what sessions did before pass over those of `live` that rest here since before
 * `longPast`: a version that didn't tell it left them, and nobody just moved them in. The others it hears of.
 */
export async function passOver(known: Known, live: readonly Live[], longPast: number, root: Root): Promise<void> {
	const { store, coordinator } = known;
	const hearing = await root.get(JoinedStore, {});
	if (await hearing.hears({ coordinator }, root)) return;
	const lookedAt = epochNow();
	const resting = live.filter((one) => one.touchedAt < longPast && !isBusy(one));
	const rows = await rowsOf(
		known,
		resting.map(({ session }) => session),
		root,
	);
	for (const { session } of resting)
		if (!rows.has(session)) await store.setThread({ coordinator, session, touchedAt: lookedAt }, root);
	// Last: should this stop in between, the next sweep begins again.
	await hearing.begin({ coordinator }, root);
}
