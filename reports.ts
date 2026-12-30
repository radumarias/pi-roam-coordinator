// How threads' work reaches the coordinator. A thread's worker tells of each run as it ends (`ended`, `run-end.ts`):
// what is worth a report is kept in the same transaction as what was seen of the thread, and a kept report goes once the
// coordinator's session took it (`deliver`), named by its run, so one sent again is placed once.
//
// What happened unseen (the plugin was off, the thread was elsewhere, a worker died) is not pieced together afterwards:
// the thread did something later than what was seen of it, so the coordinator gets one line saying when, and reads the
// thread itself. That is noticed at the thread's next run, or by a sweep once a minute over the sessions' rows, which
// wakes no session. The sweep also delivers what waited, and sees to the coordinator's own session (`own-session.ts`).
//
// Who may see a thread now is what counts, when a report goes out: everyone here can read all of a thread that is here.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	type FacetHost,
	type Host,
	NO_TIME,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { openOf, outcomeOf } from "./asked.ts";
import { ReportEntry } from "./contract.ts";
import { type First, firstReport, isNew, keepFirst } from "./joined.ts";
import { JoinedStore } from "./joined-store.ts";
import { limited, limitsMoved, limitUnknown } from "./limits.ts";
import { madeIn } from "./made.ts";
import { authorNamed } from "./maker.ts";
import { notifyMissed, notifyRun } from "./notify.ts";
import { OwnChat } from "./own.ts";
import { keepOwnSession, touched } from "./own-session.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { EXPLORED } from "./prompts.ts";
import { QueueStore } from "./queue-store.ts";
import { QuietStore } from "./quiet-store.ts";
import type { Question, Run, Said } from "./run.ts";
import { scoped } from "./scope.ts";
import {
	exploredBy,
	isBusy,
	isHome,
	type Known,
	type Live,
	namedAt,
	type Own,
	ownOf,
	placed,
	readOnlyOf,
	rowsOf,
	sessionsAt,
} from "./standing.ts";
import { CoordinatorStore, type NewReport, type StoredReport, type StoredThread, UNKNOWN } from "./store.ts";
import type { Turns } from "./turns.ts";
import { lineOf, missedText, reportText, saidText, settledLine, wroteLine } from "./words.ts";
import { askSoon } from "./worktrees.ts";

/** Runs code as the server, each time in a scope of its own: what it reached is let go of when it is done. */
type Root = Pick<Host<PiRoamPrincipal>, "root">;

/** How often the sweep looks. */
const SWEEP_MS = 60_000;

/** `Looks.arrivesMs` of its sweeps. */
const ARRIVES_MS = 30_000;

/** Sweeps at the plugin's start and once a minute from then on. */
export function serveReports(host: FacetHost<PiRoamPrincipal>, turns: Turns): void {
	contribute(host, coordinatorPlugin.id("reports"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const looks: Looks = {
			workers: async () => (await runtime.value.runner(BACKGROUND_CONTEXT))?.state() ?? {},
			started: new Map(),
			arrivesMs: ARRIVES_MS,
		};
		self.onLive(async (ctx) => {
			for (;;) {
				// Not with `ctx`: what is reached through it stays until this ends, and would keep sessions' workers up.
				await sweep(runtime.value.host, turns, looks, ctx);
				await sleep(SWEEP_MS, ctx);
			}
		});
		return {};
	});
}

/** Of how many sessions one sweep reads what they did before: each one's worker stays up until it is over. */
const FIRSTS_MAX = 10;

/** Looks after every Coordinator once; what fails for one is reported and tried again at the next sweep. */
export async function sweep(host: Root, turns: Turns, looks: Looks, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	let after: string | undefined;
	do {
		const page = await host.root(async (root) => {
			const { all } = (await root.get(CoordinatorStore, {})).coordinators;
			return all.page({}, 100, root, after === undefined ? {} : { after });
		}, ctx);
		for (const { coordinator } of page.items)
			try {
				await host.root(async (root) => {
					await sweepOne({ store: await root.get(CoordinatorStore, {}), coordinator, turns }, looks, root);
				}, ctx);
			} catch (error) {
				if (ctx.abortSignal?.aborted === true) throw error;
				reportError("coordinator: a sweep", error, ctx);
			}
		after = page.next;
	} while (after !== undefined);
}

/** The sweep of one Coordinator (see the file's head); nothing while its workspace is archived. */
async function sweepOne(known: Known, looks: Looks, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if ((await placed((await ownOf(known, root)).place, root)) === undefined) return;
	await keepOwnSession(known, root);
	const own = await ownOf(known, root);
	const live = await sessionsAt(own, root);
	const sessions = live.map(({ session }) => session);
	const rows = await rowsOf(known, sessions, root);
	const { store, coordinator } = known;
	await limitsMoved(coordinator, sessions, root);
	// Those that rested here long before a version came that tells of them stay as they are.
	const isFirst = await (await root.get(JoinedStore, {})).begin({ coordinator }, root);
	const longPast = epochNow() - (looks.longPastMs ?? LONG_PAST_MS);
	let firsts = 0;
	for (const one of live) {
		const row = rows.get(one.session);
		if (isFirst && row === undefined && one.touchedAt < longPast) {
			await store.setThread({ coordinator, session: one.session, touchedAt: one.touchedAt }, root);
			continue;
		}
		if (row?.here === false) await store.setThread({ coordinator, session: one.session, here: true }, root);
		if (isBusy(one)) await refreshed(one, looks, root);
		else if (!unseen(one.touchedAt, row?.touchedAt ?? NO_TIME, looks)) continue;
		// `line`: known to a version that didn't note what it saw.
		else if (row === undefined || (isNew(row) && row.line === "")) {
			if (firsts < FIRSTS_MAX && (await keepFirst(known, one, root))) firsts += 1;
		} else await missed(known, one, looks, root);
	}
	await markAbsent(known, own, new Set(sessions), root);
	await deliver(known, root);
}

/** What sweeps look at beside the store: which sessions' workers run, and the sessions started to say how they stand. */
export type Looks = {
	readonly workers: () => Promise<Readonly<Record<SessionId, unknown>>>;
	/** Each with when it last said something: started once for that, not at every sweep. */
	readonly started: Map<SessionId, EpochMs>;
	/** How long a run's end may take to get here before it counts as missed. */
	readonly arrivesMs: number;
	/** How far back a thread of before is worth a word (`LONG_PAST_MS`). */
	readonly longPastMs?: number;
};

/**
 * A session whose worker died as its run ended stays busy in Roam's rows until someone opens it: nobody is left to say
 * that it is done. So one said to be busy without a worker is started once, and tells.
 */
async function refreshed({ session, touchedAt }: Live, looks: Looks, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if ((await looks.workers())[session] !== undefined || looks.started.get(session) === touchedAt) return;
	try {
		await (await root.get(SessionControl, { session })).answer({}, root);
		// Only then: one that didn't start is tried again by the next sweep.
		looks.started.set(session, touchedAt);
	} catch (error) {
		reportError("coordinator: starting a session that seems busy", error, root);
	}
}

/** How far back a thread of before is worth a word. */
const LONG_PAST_MS = 7 * 24 * 3_600_000;

/** Whether something was said at `touchedAt` that wasn't seen, when all was up to `seen`. */
function unseen(touchedAt: EpochMs, seen: EpochMs, { arrivesMs }: Looks): boolean {
	return touchedAt > seen && touchedAt < epochNow() - arrivesMs;
}

/** Records that thread `live` did something unseen. */
async function missed(
	{ store, coordinator, turns }: Known,
	live: Live,
	looks: Looks,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { session, touchedAt } = live;
	await turns.in(`thread:${coordinator}:${session}`, async () => {
		const row = await wholeOf(store, { coordinator, session }, root);
		if (row === undefined || !unseen(touchedAt, row.touchedAt, looks)) return;
		const asking = (await openOf(row.questions, root)).length > 0;
		const seen = { coordinator, session, touchedAt, asking, givenAt: NO_TIME };
		// A row of a version that didn't note what it saw: whether something was missed isn't known, so it is said once,
		// unless that is long past.
		if (row.touchedAt === NO_TIME && touchedAt < epochNow() - LONG_PAST_MS) return store.setThread(seen, root);
		const explored = (await exploredBy([session], root)).size > 0;
		const report = missedReport(row, touchedAt, touchedAt, explored);
		const line = explored ? EXPLORED : await newestLine(session, root);
		await notifyMissed(coordinator, session, touchedAt, root);
		await store.record({ ...seen, line, resolved: false, said: "", reports: [report] }, root);
		await limitUnknown(session, root);
		// It may have opened a pull request.
		await askSoon(session, root);
	});
}

/** How far back the newest answer is looked for, in entries. */
const ANSWER_ENTRIES = 50;

/** The line of a thread that did something unseen: its newest answer's. This starts its session, once per gap. */
async function newestLine(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<string> {
	try {
		const control = await root.get(SessionControl, { session });
		const { answers } = await control.answer({ entries: ANSWER_ENTRIES }, root);
		return lineOf(answers.at(-1)?.text ?? "");
	} catch (error) {
		reportError("coordinator: reading a thread's newest answer", error, root);
		return "";
	}
}

/**
 * What the coordinator hears of a thread, last seen as `row`, that did something unseen until `to`: to read it, unless it
 * was asked for a setup (`explored`).
 */
function missedReport(
	{ taken, touchedAt, said }: StoredThread,
	to: EpochMs,
	run: number,
	explored: boolean,
): NewReport {
	const text = explored ? EXPLORED : missedText({ after: taken, from: touchedAt, to });
	return { run, at: to, outcome: "missed", text, said };
}

/** The row of a thread with what people said there. */
async function wholeOf(
	store: Known["store"],
	thread: Pick<StoredThread, "coordinator" | "session">,
	root: Ctx<PiRoamPrincipal>,
): Promise<StoredThread | undefined> {
	return (await store.whole.one.page(thread, 1, root)).items[0];
}

/** Marks the threads that aren't in the workspace any more, so the list needn't read them. */
async function markAbsent(
	{ store, coordinator }: Known,
	{ place }: Own,
	live: ReadonlySet<SessionId>,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const absent: SessionId[] = [];
	let after: string | undefined;
	do {
		const page = await store.threads.here.page({ coordinator }, 500, root, after === undefined ? {} : { after });
		for (const { session } of page.items) if (!live.has(session)) absent.push(session);
		after = page.next;
	} while (after !== undefined);
	// Asked again: one made since `live` was read is here.
	for (const session of absent)
		if ((await placed(session, root))?.parent !== place)
			await store.setThread({ coordinator, session, here: false }, root);
}

/**
 * Run `run` of session `session` ended: what is worth a report is kept, then what waits goes out, which nobody waits for:
 * the coordinator's worker may have to start first, and the thread's would stop before it told of its next run. Nothing
 * for a session elsewhere; one of the coordinator's own only says that something happened, and that it does nothing now.
 *
 * It takes no context of its caller's: a worker with nothing left to do stops by itself, which may be while the
 * coordinator's is still starting, and must not take this with it.
 */
export function ended(host: Root, known: Known, session: SessionId, ended: Run): Promise<null> {
	return host.root(async (root) => {
		// Of an answer in a thread that was asked for a setup only that there is one.
		const explored = (await exploredBy([session], root)).size > 0;
		const own = await ownOf(known, root);
		if ((await placed(session, root))?.parent !== own.place) return null;
		await touched(own.place, root);
		const isTheirs = ended.outcome === "failed" && (await isLeftToPeople(known, session, ended, root));
		const { ran, goesOn } = await limited(known, own, session, { run: ended, isTheirs }, root);
		const run = explored && ran.outcome === "answered" ? { ...ran, text: EXPLORED, quiet: true } : ran;
		// Its own run's end has what waited for that go.
		if (session !== own.session) {
			const { store, coordinator, turns } = known;
			await turns.in(`thread:${coordinator}:${session}`, async () => {
				const row = await wholeOf(store, { coordinator, session }, root);
				const { isToKnow, ...news } = await told(run, row, { coordinator, session }, explored, root);
				// First: it would be told loudly otherwise if this stopped in between.
				const isQuiet = needsNothing(run) && news.reports.some((one) => one.run === run.run && one.said === "");
				if (isQuiet || isToKnow)
					await (await root.get(QuietStore, {})).mark({ coordinator, session, run: run.run }, root);
				const queue = await root.get(QueueStore, {});
				const isRun = run.outcome === "answered" && (await queue.isRun({ thread: session, coordinator }, root));
				const done = isRun && isQuiet && !news.asking && (await onlyReads(known, session, root));
				// First, as it is once each: what is recorded is not looked at again.
				const isMissed = news.reports.some(({ outcome }) => outcome === "missed");
				// What was proposed waits for people, though not for the coordinator.
				const isDone = (!isQuiet || explored) && !news.asking;
				await notifyRun(coordinator, session, run, { isMissed, isDone, goesOn }, root);
				await store.record({ coordinator, session, ...news, ...(done ? { resolved: true } : {}) }, root);
				if (isRun) await queue.endRun({ thread: session }, root);
			});
		} else await notifyRun(known.coordinator, session, run, { isMissed: false, isDone: false, goesOn }, root);
		// With a store of its own: the caller's ends with its call. What fails, the sweep tries again.
		const goes = async (own: Ctx<PiRoamPrincipal>) =>
			deliver({ ...known, store: await own.get(CoordinatorStore, {}) }, own, session);
		void scoped(host, goes, "delivering reports", BACKGROUND_CONTEXT);
		return null;
	}, BACKGROUND_CONTEXT);
}

/** Whether a thread waits for people's answer after `run`, or they are done with it. */
async function isLeftToPeople(
	{ store, coordinator }: Known,
	session: SessionId,
	{ asks }: Run,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const row = await wholeOf(store, { coordinator, session }, root);
	return row?.resolved === true || (await openOf([...(row?.questions ?? []), ...asks], root)).length > 0;
}

/**
 * Whether nothing is needed of the coordinator: a failure is for it, whatever the thread said before (as is what people
 * said there).
 */
const needsNothing = ({ quiet, outcome }: Run) => quiet === true && outcome === "answered";

/**
 * Whether a thread only reads. A schedule's run in one is done with once it needs nothing: else one would be left each
 * time, with nobody to look at it. Another may have changed something, and that people are to see.
 */
const onlyReads = async ({ coordinator }: Known, session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> =>
	(await readOnlyOf(coordinator, [session], root)).has(session);

/** The most questions kept of a thread until their end is seen. */
const QUESTIONS_KEPT = 20;

/** What a thread's row and its reports become with `run`, after `row`. */
async function told(
	run: Run,
	row: StoredThread | undefined,
	thread: Pick<StoredThread, "coordinator" | "session">,
	explored: boolean,
	root: Ctx<PiRoamPrincipal>,
) {
	const reports: NewReport[] = [];
	const taken = row?.taken ?? UNKNOWN;
	let said = row?.said ?? "";
	if (row !== undefined && row.touchedAt !== NO_TIME && run.before > row.touchedAt) {
		// Named by the entry before the run's last: its own first or later, so no other run's.
		reports.push(missedReport(row, run.before, run.run - 1, explored));
		said = "";
	}
	let first: First | undefined;
	if (isNew(row) && run.before !== NO_TIME) {
		// Named the same way. A worker of a version before doesn't say where the run began.
		const named = { run: run.run - 1, at: run.before, until: run.first ?? run.run, explored };
		first = await firstReport(thread, named, root);
	}
	reports.push(...(first?.reports ?? []));
	// A run going on with a failed one begins with what was told of that.
	const lately = run.said.filter(({ entry }) => entry > taken);
	const known = [...(row?.questions ?? []), ...(first?.questions ?? []), ...run.asks];
	said = saidText(said, await Promise.all(lately.map((one) => lineSaid(one, known, root))));
	const settled = new Set(run.said.flatMap((one) => (one.kind === "settled" ? [one.request] : [])));
	const questions = known.filter(({ request }) => !settled.has(request)).slice(-QUESTIONS_KEPT);
	const open = await openOf(questions, root);
	const seen = {
		taken: run.run,
		touchedAt: run.endedAt,
		here: true,
		givenAt: NO_TIME,
		questions,
		asking: open.length > 0,
	};
	// Only where there is none: it may be given another meanwhile.
	const had = row?.line || first === undefined ? {} : { line: first.line };
	if (run.outcome === "stopped" || !run.news) return { ...seen, ...had, said, reports, isToKnow: false };
	const line = lineOf(run.text) || row?.line || first?.line || "";
	// Work, or a person's words in a thread that waited for an answer: they answer it, with or without its card. One that
	// ends with a question waits for a person, in their list; the coordinator hears of it with the answer.
	const isOpen = (one: Question) => settled.has(one.request) || open.includes(one);
	const asked = row?.asking === true || first?.questions.some(isOpen) === true;
	const worth = run.work || (asked && run.said.some(({ kind }) => kind === "wrote"));
	const outcomes = await Promise.all(
		run.asks.filter(({ request }) => !settled.has(request)).map(({ request }) => outcomeOf(request, root)),
	);
	// One it took back itself waits for nobody, though its end may be recorded only later.
	const asks = outcomes.some(({ kind }) => kind !== "closed");
	// What people have done in one that just came is part of what was done before: the coordinator hears it, too.
	const isToKnow = !worth && first !== undefined && run.outcome === "answered";
	if ((worth || isToKnow) && !asks) {
		reports.push({
			run: run.run,
			at: run.endedAt,
			outcome: run.outcome,
			text: run.text,
			said,
		});
		said = "";
	}
	return { ...seen, line, resolved: false, said, reports, isToKnow };
}

/** What a person did in a thread, as a line for the coordinator; `""` for a question taken back. */
async function lineSaid(one: Said, questions: readonly Question[], ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	if (one.kind === "wrote") return wroteLine(one);
	if (one.status === "closed") return "";
	const outcome = await outcomeOf(one.request, ctx);
	const names =
		outcome.kind === "resolved"
			? outcome.answers.flatMap(({ name }) => name ?? [])
			: outcome.kind === "declined"
				? [outcome.name ?? ""].filter((name) => name !== "")
				: [];
	const kept = questions.find(({ request }) => request === one.request);
	const question = kept === undefined || kept.cut ? one.asked : kept;
	return settledLine({ entry: one.entry, names, question, status: one.status, answer: one.answer });
}

/**
 * The chats that were stopped with something still waiting there: what needs nothing isn't tried again before their next
 * run ended, as trying starts their workers.
 */
const stopped = new Set<SessionId>();

/**
 * Delivers the reports kept, after a run of session `ran` if one ended, each thread's in order. Before each one it
 * looks where both are now: the coordinator's session, which gets nothing outside its workspace, and the thread, of
 * which nothing is told while it is Private, archived or elsewhere. What can't go now stays for a later sweep.
 */
export async function deliver(known: Known, root: Ctx<PiRoamPrincipal>, ran?: SessionId): Promise<void> {
	const { store, coordinator, turns } = known;
	await turns.in(`deliver:${coordinator}`, async () => {
		if (ran !== undefined) stopped.delete(ran);
		const quiet = await root.get(QuietStore, {});
		const held = new Map<SessionId, readonly StoredReport[]>();
		let after: string | undefined;
		do {
			const from = after === undefined ? {} : { after };
			const page = await store.reports.ofCoordinator.page({ coordinator }, 20, root, from);
			for (const report of page.items) {
				const own = await ownOf(known, root);
				if (!(await isHome(own, root))) return;
				const { session, run, outcome } = report;
				const mayRest = outcome === "answered" || outcome === "joined";
				const isQuiet = mayRest && (await quiet.is({ coordinator, session, run }, root));
				const waiting = [...(held.get(session) ?? []), report];
				// What needs nothing may have to wait, but not when something follows that does.
				if (isQuiet && (waiting.length > 1 || stopped.has(own.session))) {
					held.set(session, waiting);
					continue;
				}
				for (const one of waiting) {
					const row = { coordinator, session, run: one.run };
					// It may have been placed before, without this having noted it.
					let went = (isQuiet || one !== report) && (await send(known, one, true, root));
					if (!went && !isQuiet) {
						// First: told this way, it is never tried the quiet way again, where it would be placed twice.
						if (one !== report) await quiet.drop(row, root);
						went = await send(known, one, false, root);
					}
					if (!went) {
						if (isQuiet) held.set(session, waiting);
						break;
					}
					await store.delivered(row, root);
					if (isQuiet || one !== report) await quiet.drop(row, root);
				}
				if (!isQuiet) held.delete(session);
			}
			after = page.next;
		} while (after !== undefined);
	});
}

/**
 * The chat a report of `session` goes to and the thread's name, by where both are now; `undefined` while the chat is
 * outside its workspace, or the thread Private, archived or elsewhere.
 */
async function deliverable(known: Known, session: SessionId, root: Ctx<PiRoamPrincipal>) {
	const own = await ownOf(known, root);
	const name = await namedAt(own, session, root);
	if (name === undefined || !(await isHome(own, root))) return undefined;
	return { chat: own.session, name };
}

/**
 * Puts a thread's report before the coordinator, once per run, a `quiet` one without waking it;
 * `false` while it can't go (see `deliverable`, `OwnChat`).
 */
async function send(known: Known, report: StoredReport, quiet: boolean, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const { session, run, outcome, text, said } = report;
	// Before anything is started for it.
	const before = await deliverable(known, session, root);
	if (before === undefined) return false;
	const made = outcome === "missed" ? [] : await madeIn(session, root);
	const control = await root.get(SessionControl, { session: before.chat });
	// Its worker is up once it answered: from here to the send nothing waits, so both are looked at now.
	await control.answer({}, root);
	const now = await deliverable(known, session, root);
	if (now?.chat !== before.chat) return false;
	const input = {
		text: reportText({ thread: session, name: now.name, outcome, text, said, made, quiet }),
		entry: { kind: ReportEntry.kind, data: { thread: session, outcome, text, made, quiet } },
		author: authorNamed(now.name),
		requestId: `coordinator:report:${session}:${run}`,
	};
	if (quiet) {
		const how = await (await root.get(OwnChat, { session: now.chat })).place(input, root);
		if (how === "stopped") stopped.add(now.chat);
		return how === "placed";
	}
	await control.send({ ...input, whenBusy: "followUp" }, root);
	return true;
}
