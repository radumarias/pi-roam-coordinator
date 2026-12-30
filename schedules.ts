// The schedules of a coordinated workspace: how people and the coordinator set them, and the loop that has their runs
// begin. The server keeps what is due, so nothing depends on a model remembering it. A run is a new thread that waits in
// the queue like all else: the limit and a pause hold for it. What was missed while the server was off happens once, and
// so does what is due while the last run still waits or works: runs never pile up.

import {
	type Ctx,
	contribute,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { Bell } from "./bell.ts";
import { SCHEDULES_MAX, type Schedule, type ScheduleWhole, type SetSchedule, type When } from "./contract.ts";
import { messages } from "./messages.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { QueueStore, workId } from "./queue-store.ts";
import { isZone, nextRun, ownZone, runText, whenText } from "./schedule.ts";
import type { StoredSchedule } from "./schedule-store.ts";
import { scoped } from "./scope.ts";
import { ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, inWorkspace, taskOf } from "./threads.ts";
import type { Turns } from "./turns.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The longest between two looks: a computer that slept runs what it missed soon after. */
const LOOK_MS = 60_000;

/** How soon the loop looks again when something kept it from what is due. */
const AGAIN_MS = 5_000;

/** What acting on schedules needs beside the rest: the bell of the loop that has them run. */
type Scheduling = Acting & { readonly due: Bell };

/** A schedule as lists show it. */
export const shownSchedule = ({ id, title, when, zone, next, readOnly }: StoredSchedule): Schedule => {
	return { id, title, when, zone, next, on: next !== 0, readOnly };
};

/** Schedule `id` whole; refused where it is gone. */
export function scheduled({ queue, coordinator, host }: Acting, id: string, ctx: Root): Promise<ScheduleWhole> {
	return host().root(async (root) => {
		const row = await queue.schedule({ id, coordinator }, root);
		if (row === null) throw none(id);
		return { ...shownSchedule(row), brief: row.brief };
	}, ctx);
}

/** Makes a schedule, or changes the one named (see `inWorkspace` for who may). */
export function schedule(
	acting: Scheduling,
	opened: WorkspaceId,
	{ id, on, ...said }: SetSchedule,
	ctx: Root,
): Promise<Schedule> {
	const { queue, coordinator, turns, due } = acting;
	const act = async (_own: unknown, root: Root) => {
		if (said.zone !== undefined && !isZone(said.zone))
			throw invalid("args", `coordinator: "${said.zone}" is no time zone: name one like Europe/Berlin`, {
				message: messages.message("scheduleZone", said.zone),
			});
		const kept = id === undefined ? await add(said, on, root) : await change(id, said, on, root);
		due.ring();
		return shownSchedule(kept);
	};
	const add = async (
		{ title, brief, when, zone = ownZone(), model, code = true, readOnly = false }: typeof said,
		on = true,
		root: Root,
	) => {
		if (title === undefined || brief === undefined || when === undefined)
			throw invalid("args", "coordinator: a new schedule needs a `title`, a `brief` and `when`");
		const next = nextOf(when, zone);
		const said = { title, model: model ?? null, code, readOnly, when, zone, next: on ? next : 0 };
		const row = { id: workId(), coordinator, ...said };
		if (!(await queue.addSchedule({ ...row, brief }, root)))
			throw invalid("args", `coordinator: at most ${SCHEDULES_MAX} schedules: drop one first`, {
				message: messages.message("scheduleFull", SCHEDULES_MAX),
			});
		return { ...row, thread: "" };
	};
	const change = async (id: string, changes: typeof said, on: boolean | undefined, root: Root) => {
		const before = await queue.schedule({ id, coordinator }, root);
		if (before === null) throw none(id);
		const isOn = on ?? before.next !== 0;
		const { when = before.when, zone = before.zone } = changes;
		// One whose time stays goes on as it was: a run that is due isn't put off by another name.
		const isMoved = changes.when !== undefined || changes.zone !== undefined || before.next === 0;
		const next = !isOn ? { next: 0 } : isMoved ? { next: nextOf(when, zone) } : {};
		if (!(await queue.changeSchedule({ id, coordinator, changes: { ...changes, ...next } }, root))) throw none(id);
		return { ...before, ...changes, ...next };
	};
	return turns.in(`schedule:${coordinator}`, () => inWorkspace(acting, opened, act, ctx));
}

/** Drops schedule `id` (see `inWorkspace` for who may); what it started stays. */
export function unschedule(acting: Acting, opened: WorkspaceId, id: string, ctx: Root): Promise<null> {
	const { queue, coordinator } = acting;
	const act = async (_own: unknown, root: Root) => {
		if (!(await queue.dropSchedule({ id, coordinator }, root))) throw none(id);
		return null;
	};
	return inWorkspace(acting, opened, act, ctx);
}

const none = (id: string) =>
	invalid("args", `coordinator: there is no schedule with the id ${id}`, {
		message: messages.message("scheduleGone"),
	});

/** When `when` is next from now on; refused where it never is. */
function nextOf(when: When, zone: string): number {
	const next = nextRun(when, zone, Date.now());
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
		self.onLive(async (ctx) => {
			for (;;) {
				let wait = AGAIN_MS;
				const look = async (root: Root) => {
					const queue = await root.get(QueueStore, {});
					const now = Date.now();
					const found = await queue.dueSchedules({ at: now }, root);
					// Whatever is left of what is due is looked for again soon.
					let isDone = true;
					for (const one of found.due) {
						try {
							if (await run(one, turns, now, root)) next.ring();
						} catch (error) {
							root.abortSignal?.throwIfAborted();
							isDone = false;
							reportError(`coordinator: the schedule "${one.title}"`, error, root);
						}
					}
					if (isDone) wait = found.next === 0 ? LOOK_MS : Math.min(Math.max(found.next - Date.now(), 0), LOOK_MS);
				};
				await scoped(runtime.value.host, look, "looking for what is due", ctx);
				await due.wait(wait, ctx);
			}
		});
		return {};
	});
}

/** Has `one`, due by `now`, run and be due again; whether a run went into the queue. */
async function run(one: StoredSchedule, turns: Turns, now: number, root: Root): Promise<boolean> {
	const { id, coordinator, when, zone, thread } = one;
	const queue = await root.get(QueueStore, {});
	const brief = (await queue.schedule({ id, coordinator }, root))?.brief;
	if (brief === undefined) return false;
	// From when it was due on: every so many hours stays that, however late this look is.
	const planned = when.every === "once" ? 0 : (nextRun(when, zone, one.next) ?? 0);
	const next = planned === 0 || planned > now ? planned : (nextRun(when, zone, now) ?? 0);
	const known = { store: await root.get(CoordinatorStore, {}), coordinator, turns };
	const isAtWork =
		thread !== "" && (await standing(known, await ownOf(known, root), root)).working.has(thread as SessionId);
	const { readOnly, ...task } = taskOf({ ...one, model: one.model ?? undefined, brief });
	const work = isAtWork ? null : { ...task, id: workId(readOnly), text: runText(brief, when, zone) };
	return queue.runSchedule({ id, was: one.next, next, work }, root);
}
