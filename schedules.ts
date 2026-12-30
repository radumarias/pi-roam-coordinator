// The schedules of a coordinated workspace: how people and the coordinator set them, and the loop that has their runs
// begin. The server keeps what is due, so nothing depends on a model remembering it. A run is a new thread that waits in
// the queue like all else: the limit and a pause hold for it. What was missed while the server was off happens once, and
// what is due while the last run still waits, works or asks people is left out: runs never pile up.

import {
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	type FacetHost,
	invalid,
	NO_TIME,
	type PiRoamPrincipal,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { Bell } from "./bell.ts";
import { SCHEDULES_MAX, type ScheduleWhole, type SetSchedule, type When } from "./contract.ts";
import { LimitStore } from "./limit-store.ts";
import { messages } from "./messages.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore, runId, workId } from "./queue-store.ts";
import { mustKnow } from "./repository-store.ts";
import { giving } from "./room.ts";
import { isZone, nextRun, ownZone, runText, tidied, whenText } from "./schedule.ts";
import type { LastRun, StoredSchedule } from "./schedule-store.ts";
import { whenDue } from "./scope.ts";
import { isHome, type Known, ownOf, type Standing, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, inWorkspace, taskOf } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { firstOf } from "./work-store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** What acting on schedules needs beside the rest: the bell of the loop that has them run. */
type Scheduling = Acting & { readonly due: Bell };

/** A schedule whole, as those see it who may. */
const wholeOf = ({ id, title, when, zone, next, brief, readOnly, repositories }: StoredSchedule): ScheduleWhole => ({
	id,
	title,
	when,
	zone,
	next,
	brief,
	readOnly,
	repositories,
});

/** Schedule `id` whole; refused where it is gone. */
export function scheduled({ queue, coordinator, host }: Acting, id: string, ctx: Root): Promise<ScheduleWhole> {
	return host().root(async (root) => {
		const row = await queue.schedule({ id, coordinator }, root);
		if (row === null) throw none(id);
		return wholeOf(row);
	}, ctx);
}

/** Makes a schedule, or changes the one named (see `inWorkspace` for who may). */
export function schedule(
	acting: Scheduling,
	opened: WorkspaceId,
	{ id, on, when, ...rest }: SetSchedule,
	ctx: Root,
): Promise<ScheduleWhole> {
	const { queue, coordinator, due } = acting;
	const said = { ...rest, ...(when === undefined ? {} : { when: tidied(when) }) };
	const act = async (_own: unknown, root: Root) => {
		if (said.zone !== undefined) mustZone(said.zone);
		if (said.repositories !== undefined) await mustKnow(acting, said.repositories, root);
		const kept = id === undefined ? await add(said, on, root) : await change(id, said, on, root);
		due.ring();
		return wholeOf(kept);
	};
	const add = async (
		{
			title,
			brief,
			when,
			zone = ownZone(),
			model = null,
			code = true,
			readOnly = false,
			repositories = [],
		}: typeof said,
		on = true,
		root: Root,
	) => {
		if (title === undefined || brief === undefined || when === undefined)
			throw invalid("args", "coordinator: a new schedule needs a `title`, a `brief` and `when`");
		const next = nextOf(when, zone);
		const said = { title, brief, model, code, readOnly, repositories, when, zone, next: on ? next : NO_TIME };
		const row = { id: workId(), coordinator, ...said };
		if (!(await queue.addSchedule(row, root)))
			throw invalid("args", `coordinator: at most ${SCHEDULES_MAX} schedules: drop one first`, {
				message: messages.message("scheduleFull", SCHEDULES_MAX),
			});
		return { ...row, thread: "" };
	};
	const change = async (id: string, changes: typeof said, on: boolean | undefined, root: Root) => {
		const before = await queue.schedule({ id, coordinator }, root);
		if (before === null) throw none(id);
		const isOn = on ?? before.next !== NO_TIME;
		const { when = before.when, zone = before.zone } = changes;
		// One whose time stays goes on as it was, said again or not: a run that is due isn't put off by another name.
		const isMoved = before.next === NO_TIME || whenText(when, zone) !== whenText(before.when, before.zone);
		const next = !isOn ? { next: NO_TIME } : isMoved ? { next: nextOf(when, zone) } : {};
		const now = { ...before, ...changes, ...next };
		const kept = { id, coordinator, changes: { ...changes, ...next }, work: runOf(now) };
		if (!(await queue.changeSchedule(kept, root))) throw none(id);
		return now;
	};
	// Its run that waits changes with it, but not while that is being given.
	return giving(acting, () => inWorkspace(acting, opened, act, ctx));
}

/** A run of a schedule as it is now, as work that waits. */
function runOf({ title, brief, model, code, readOnly, repositories, when, zone }: StoredSchedule) {
	const { readOnly: reads, ...task } = taskOf({
		title,
		brief,
		model: model ?? undefined,
		code,
		readOnly,
		repositories,
	});
	return { ...task, id: runId(reads), text: runText(brief, when, zone) };
}

/** Drops schedule `id` (see `inWorkspace` for who may); what it started stays. */
export function unschedule(acting: Acting, opened: WorkspaceId, id: string, ctx: Root): Promise<null> {
	const { queue, coordinator } = acting;
	const act = async (_own: unknown, root: Root) => {
		if (!(await queue.dropSchedule({ id, coordinator }, root))) throw none(id);
		return null;
	};
	// Its run that waits goes, too, but not while that is being given.
	return giving(acting, () => inWorkspace(acting, opened, act, ctx));
}

function mustZone(zone: string): void {
	if (!isZone(zone))
		throw invalid("args", `coordinator: "${zone}" is no time zone: name one like Europe/Berlin`, {
			message: messages.message("scheduleZone", zone),
		});
}

const none = (id: string) =>
	invalid("args", `coordinator: there is no schedule with the id ${id}`, {
		message: messages.message("scheduleGone"),
	});

/** When `when` is next from now on, by the clocks of `zone`; refused where it never is, and for no time zone. */
export function nextOf(when: When, zone: string): EpochMs {
	mustZone(zone);
	const next = nextRun(when, zone, epochNow());
	if (next === undefined)
		throw invalid("args", `coordinator: there is no such time ahead: ${whenText(when, zone)}`, {
			message: messages.message("schedulePast"),
		});
	return next;
}

/** Has the schedules' runs begin when they are due, for as long as the plugin runs (see the file's head). */
export function serveSchedules(
	host: FacetHost<PiRoamPrincipal>,
	{ turns, next, due }: { readonly turns: Turns; readonly next: Bell; readonly due: Bell },
): void {
	contribute(host, coordinatorPlugin.id("schedule-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive((ctx) =>
			whenDue(
				{
					host: () => runtime.value.host,
					bell: due,
					look: async (now, root) => {
						const found = await (await root.get(QueueStore, {})).dueSchedules({ at: now }, root);
						return { ...found, due: Map.groupBy(found.due, (row) => row.coordinator) };
					},
					act: async (coordinator, rows, root) => {
						const known = { store: await root.get(CoordinatorStore, {}), coordinator, turns };
						if (await giving(known, () => runAll(known, rows, root))) next.ring();
					},
					what: "starting what is due",
				},
				ctx,
			),
		);
		return {};
	});
}

/**
 * Has a Coordinator's schedules `due` run, and be due again; whether any run went into the queue. While
 * its own session is away nothing starts: they stay due, and run once when that is back.
 */
async function runAll(known: Known, due: readonly { readonly id: string }[], root: Root): Promise<boolean> {
	const own = await ownOf(known, root);
	if (!(await isHome(own, root))) return false;
	const found = await standing(known, own, root);
	const queue = await root.get(QueueStore, {});
	const limits = await root.get(LimitStore, {});
	let any = false;
	for (const { id } of due) {
		const now = epochNow();
		// As it is now: it may have been changed since it was found.
		const row = await queue.schedule({ id, coordinator: known.coordinator }, root);
		if (row === null || row.next === NO_TIME || row.next > now) continue;
		const { when, zone, next: was } = row;
		// From when it was due on: every so many hours stays that, however late this look is.
		const planned = when.every === "once" ? NO_TIME : (nextRun(when, zone, was) ?? NO_TIME);
		const next = planned === NO_TIME || planned > now ? planned : (nextRun(when, zone, now) ?? NO_TIME);
		const thread = row.thread as SessionId;
		// One that goes on after its usage limit is still at it.
		const waits = (await limits.of({ session: thread }, root)) !== null;
		const last = waits ? "works" : lastRun(thread, found);
		if (await queue.runSchedule({ id, was, next, last, work: runOf(row) }, root)) any = true;
	}
	return any;
}

/** How the thread of a schedule's last run is: one that asks people something, or that hasn't heard its work yet, its folder made or not, is at it. */
function lastRun(thread: SessionId, { threads, rows, folders, working }: Standing): LastRun {
	if (working.has(thread)) return "works";
	if (!threads.some(({ session }) => session === thread)) return "away";
	const [row, folder] = [rows.get(thread), firstOf(folders.get(thread))];
	const waits = row?.asking === true || folder?.due === true;
	return waits && row?.resolved !== true ? "works" : "rests";
}
