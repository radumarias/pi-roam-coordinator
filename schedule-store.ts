// The schedules, as the store of work that waits keeps them (`queue-store.ts`): their table and what is done with it. In
// that store, as a run goes into the queue and its schedule on to the next in one transaction, so a stop in between
// neither loses a run nor starts it twice.

import {
	and,
	arr,
	bool,
	type Ctx,
	EpochMs,
	eq,
	evolveTable,
	gt,
	type Implementation,
	int,
	json,
	lte,
	method,
	NO_TIME,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	type StoreSelf,
	str,
	type Tx,
	union,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, SCHEDULES_MAX, Schedule, When } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import type { QueueStore } from "./queue-store.ts";
import { Task } from "./task.ts";

/** What a schedule says of its threads and of when; `next`: when that is, `NO_TIME` while it is off. */
const Said = {
	title: Task.title,
	model: Task.model,
	code: Task.code,
	readOnly: bool(),
	repositories: Task.repositories,
	when: When,
	zone: str(),
	next: EpochMs,
};

const Known = { id: str(), coordinator: CoordinatorId };

/** A schedule as it is made; `brief`: what its threads are to do, which may be long. */
const Made = { ...Known, ...Said, brief: str() };

const { repositories: _repositories, ...MadeFirst } = Made;

/** A schedule as stored; `thread`: the one its last run began (`""`: none yet). */
export const StoredSchedule = obj({ ...Made, thread: str() });

/** A schedule as stored (see `StoredSchedule`). */
export type StoredSchedule = Static<typeof StoredSchedule>;

/**
 * How the thread of a schedule's last run is: it works or waits for people (`works`), it is there (`rests`), or not (`away`:
 * archived, Private, deleted or none yet). What an `away` one is still to hear holds up no other run.
 */
const LastRun = oneOf("works", "rests", "away");

/** How the thread of a schedule's last run is (see `LastRun`). */
export type LastRun = Static<typeof LastRun>;

/** What there is of schedules in `QueueStore`. */
export const SCHEDULE_MEMBERS = {
	/** A Coordinator's, the oldest first. */
	schedules: queries(Schedule, { of: obj({ coordinator: CoordinatorId }) }),
	/** One whole; `null` where it is gone. */
	schedule: method(obj(Known), union([StoredSchedule, nul()])),
	/** Keeps a new one; `false` where there are as many as there may be. */
	addSchedule: method(obj(Made), bool()),
	/**
	 * Changes one, and with it its run that waits in the queue: out of there where it is off now, else `work`, what a run of
	 * the changed one is; `false` where it is gone.
	 */
	changeSchedule: method(
		obj({
			...Known,
			changes: obj({
				title: opt(Said.title),
				brief: opt(Made.brief),
				model: opt(Said.model),
				code: opt(Said.code),
				readOnly: opt(Said.readOnly),
				repositories: opt(Said.repositories),
				when: opt(Said.when),
				zone: opt(Said.zone),
				next: opt(Said.next),
			}),
			work: obj({ id: str(), ...Task }),
		}),
		bool(),
	),
	/** Drops one, with its run that waits in the queue; `false` where it is gone. */
	dropSchedule: method(obj(Known), bool()),
	/** Those due at `at`, the longest due first, and when the first after these is (`NO_TIME`: there is none). */
	dueSchedules: method(obj({ at: EpochMs }), obj({ due: arr(obj(Known)), next: EpochMs })),
	/**
	 * Has one that was due at `was` be due at `next` from now on, or gone at `NO_TIME`, and puts `work` in the queue; whether it
	 * did. Not beside its last run: while that waits there, or its thread, which is as `last` says, is at
	 * it or still to hear something. One that is gone has no other time to run, so its work goes anyway.
	 */
	runSchedule: method(
		obj({
			id: str(),
			was: EpochMs,
			next: EpochMs,
			last: LastRun,
			work: obj({ id: str(), ...Task }),
		}),
		bool(),
	),
	/** Whether a thread is one that a Coordinator's schedule began, still at that run. */
	isRun: method(obj({ thread: str(), coordinator: CoordinatorId }), bool()),
	/** Its run ended with an answer: what it does from now on is no schedule's. */
	endRun: method(obj({ thread: str() }), nul()),
};

/** The schedules; `last`: the id its last run had in the queue, `place`: when it was made among the others. */
const SchedulesV1 = coordinatorPlugin.table("schedule", {
	version: 1,
	columns: {
		...MadeFirst,
		model: json(Said.model, { version: 1 }),
		when: json(When, { version: 1 }),
		place: int(),
		last: str(),
		thread: str(),
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "place"], by_next: ["next"], by_last: ["last"] },
});

/** Version 2: the repositories its threads work in; none in rows from before there were any. */
const Schedules = evolveTable(SchedulesV1, (table) =>
	table.add("repositories", opt(json(Said.repositories, { version: 1 }))),
);

/** The threads schedules began that are still at their run: a row each, as one that runs once is gone by then. */
const Runs = coordinatorPlugin.table("schedule-run", {
	version: 1,
	columns: { thread: str(), coordinator: CoordinatorId },
	key: ["thread"],
	indexes: { by_coordinator: ["coordinator"] },
});

/** What schedules need of the queue, in the same transaction. */
type Queueing = {
	/** Whether work `id` waits for its thread to be made. */
	readonly waits: (tx: Tx, id: string) => Promise<boolean>;
	/** Whether a thread is still to hear something. */
	readonly hears: (tx: Tx, thread: string) => Promise<boolean>;
	readonly drop: (tx: Tx, id: string) => void;
	/** Has `work` wait in the place of work `id`. */
	readonly swap: (tx: Tx, id: string, work: { readonly id: string } & Task) => Promise<void>;
	readonly put: (
		tx: Tx,
		work: { readonly id: string; readonly coordinator: CoordinatorId; readonly thread: "" } & Task,
	) => Promise<void>;
};

/** `SCHEDULE_MEMBERS` as a store serves them. */
type ScheduleMembers = Pick<Implementation<typeof QueueStore, Ctx<PiRoamPrincipal>>, keyof typeof SCHEDULE_MEMBERS>;

/** `SCHEDULE_MEMBERS` over the store `self`, and what else goes on with schedules in transactions of that store. */
export function schedulesIn(self: StoreSelf<PiRoamPrincipal>, { waits, hears, drop, swap, put }: Queueing) {
	const schedules = self.table(Schedules);
	const runs = self.table(Runs);
	// Index `by_coordinator`.
	const of = ({ coordinator }: { coordinator: CoordinatorId }, order: "asc" | "desc" = "asc") =>
		query(Schedules)
			.where((row) => eq(row.coordinator, coordinator))
			.orderBy((row) => row.place, order);
	/** The one of `coordinator` with `id`; `undefined` for none. */
	const own = async (tx: Tx, { id, coordinator }: { readonly id: string; readonly coordinator: CoordinatorId }) => {
		const row = await tx.get(schedules, { id });
		return row?.coordinator === coordinator ? row : undefined;
	};
	/** Has the run `last` not begin, unless its thread was made. */
	const callOff = async (tx: Tx, last: string) => {
		if (await waits(tx, last)) drop(tx, last);
	};
	return {
		members: {
			schedules: self.queries(
				schedules,
				{
					map: ({ id, title, when, zone, next }) => ({ id, title, when, zone, next }),
					reads: ["id", "title", "when", "zone", "next"],
				},
				{ of: (args: { coordinator: CoordinatorId }) => of(args) },
			),
			schedule: async ({ id, coordinator }, ctx) => {
				const row = await schedules.get({ id }, ctx);
				if (row === undefined || row.coordinator !== coordinator) return null;
				const { place: _place, last: _last, repositories = [], ...whole } = row;
				return { ...whole, repositories };
			},
			addSchedule: (added, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(schedules, of(added, "desc"), SCHEDULES_MAX);
					if (items.length === SCHEDULES_MAX) return false;
					tx.put(schedules, { ...added, place: (items[0]?.place ?? 0) + 1, last: "", thread: "" });
					return true;
				}, ctx),
			changeSchedule: ({ changes, work, ...one }, ctx) =>
				self.tx(async (tx) => {
					const row = await own(tx, one);
					if (row === undefined) return false;
					// The table takes no change that changes nothing.
					if (Object.keys(changes).length === 0) return true;
					let { last } = row;
					if (changes.next === NO_TIME) await callOff(tx, last);
					else if (await waits(tx, last)) {
						await swap(tx, last, work);
						last = work.id;
					}
					tx.update(schedules, { id: one.id }, { ...changes, last });
					return true;
				}, ctx),
			dropSchedule: (one, ctx) =>
				self.tx(async (tx) => {
					const row = await own(tx, one);
					if (row === undefined) return false;
					tx.delete(schedules, { id: one.id });
					await callOff(tx, row.last);
					return true;
				}, ctx),
			dueSchedules: async ({ at }, ctx) => {
				// Index `by_next`.
				const due = query(Schedules)
					.where((row) => and(gt(row.next, NO_TIME), lte(row.next, at)))
					.orderBy((row) => row.next);
				const later = query(Schedules)
					.where((row) => gt(row.next, at))
					.orderBy((row) => row.next);
				const found: Pick<StoredSchedule, keyof typeof Known>[] = [];
				for await (const { id, coordinator } of schedules.rows(due, ctx)) found.push({ id, coordinator });
				return { due: found, next: (await schedules.page(later, 1, ctx)).items[0]?.next ?? NO_TIME };
			},
			runSchedule: ({ id, was, next, last, work }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(schedules, { id });
					if (row === undefined || row.next !== was) return false;
					const isAtIt = async () =>
						last === "works" ||
						(await waits(tx, row.last)) ||
						(last === "rests" && (await hears(tx, row.thread)));
					const goes = next === NO_TIME || !(await isAtIt());
					if (goes) await put(tx, { ...work, coordinator: row.coordinator, thread: "" });
					if (next === NO_TIME) tx.delete(schedules, { id });
					else tx.update(schedules, { id }, { next, ...(goes ? { last: work.id } : {}) });
					return goes;
				}, ctx),
			isRun: async ({ thread, coordinator }, ctx) => (await runs.get({ thread }, ctx))?.coordinator === coordinator,
			endRun: ({ thread }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(runs, { thread });
					return null;
				}, ctx),
		} satisfies ScheduleMembers,
		/** The run that waited as `last` for `coordinator` began `thread`. */
		began: (tx: Tx, last: string, thread: string, coordinator: CoordinatorId) => {
			// Index `by_last`.
			tx.updateWhere(schedules, (row) => eq(row.last, last), { thread });
			tx.put(runs, { thread, coordinator });
		},
		/** Forgets a thread that is deleted. */
		forget: (tx: Tx, thread: string) => tx.delete(runs, { thread }),
		/** Forgets all of a Coordinator's. */
		clear: (tx: Tx, coordinator: CoordinatorId) => {
			tx.deleteWhere(schedules, (row) => eq(row.coordinator, coordinator));
			tx.deleteWhere(runs, (row) => eq(row.coordinator, coordinator));
		},
	};
}
