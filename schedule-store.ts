// The schedules, as the store of work that waits keeps them (`queue-store.ts`): their table and what is done with it. In
// that store, as a run goes into the queue and its schedule on to the next in one transaction, so a stop in between
// neither loses a run nor starts it twice.

import {
	and,
	arr,
	bool,
	type Ctx,
	eq,
	gt,
	type Implementation,
	int,
	json,
	lte,
	method,
	nul,
	obj,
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
import { CoordinatorId, SCHEDULES_MAX, When } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import type { QueueStore } from "./queue-store.ts";
import { Task } from "./task.ts";

/** What a schedule says of its threads and of when; `next`: when that is, `0` while it is off. */
const Said = {
	title: Task.title,
	model: Task.model,
	code: Task.code,
	readOnly: bool(),
	when: When,
	zone: str(),
	next: int(),
};

const Known = { id: str(), coordinator: CoordinatorId };

/** A schedule without its brief, which may be long; `thread`: the one its last run began (`""`: none yet). */
export const StoredSchedule = obj({ ...Known, ...Said, thread: str() });

/** A schedule as stored (see `StoredSchedule`). */
export type StoredSchedule = Static<typeof StoredSchedule>;

/** What there is of schedules in `QueueStore`. */
export const SCHEDULE_MEMBERS = {
	/** A Coordinator's, the oldest first. */
	schedules: queries(StoredSchedule, { of: obj({ coordinator: CoordinatorId }) }),
	/** One whole; `null` where it is gone. */
	schedule: method(obj(Known), union([obj({ ...Known, ...Said, brief: str(), thread: str() }), nul()])),
	/** Keeps a new one; `false` where there are as many as there may be. */
	addSchedule: method(obj({ ...Known, ...Said, brief: str() }), bool()),
	/** Changes one; `false` where it is gone. */
	changeSchedule: method(
		obj({
			...Known,
			changes: obj({
				title: opt(Said.title),
				brief: opt(str()),
				model: opt(Said.model),
				code: opt(Said.code),
				readOnly: opt(Said.readOnly),
				when: opt(Said.when),
				zone: opt(Said.zone),
				next: opt(Said.next),
			}),
		}),
		bool(),
	),
	/** Drops one; `false` where it is gone. */
	dropSchedule: method(obj(Known), bool()),
	/** Those due at `at`, the longest due first, and when the first after these is (`0`: there is none). */
	dueSchedules: method(obj({ at: int() }), obj({ due: arr(StoredSchedule), next: int() })),
	/**
	 * Has one that was due at `was` be due at `next` from now on, or gone at `0`, and puts `work` in the queue unless its last run
	 * still waits there; whether it did.
	 */
	runSchedule: method(
		obj({ id: str(), was: int(), next: int(), work: union([obj({ id: str(), ...Task }), nul()]) }),
		bool(),
	),
};

/** The schedules; `last`: the id its last run had in the queue, `place`: when it was made among the others. */
const Schedules = coordinatorPlugin.table("schedule", {
	version: 1,
	columns: {
		...Known,
		...Said,
		model: json(Said.model, { version: 1 }),
		when: json(When, { version: 1 }),
		brief: str(),
		place: int(),
		last: str(),
		thread: str(),
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "place"], by_next: ["next"], by_last: ["last"] },
});

/** The columns of `StoredSchedule`. */
const LISTED = ["id", "coordinator", "title", "model", "code", "readOnly", "when", "zone", "next", "thread"] as const;

/** The most looked at that are due: the rest is due still at the next look. */
const DUE_MAX = 100;

/** What putting a run in the queue takes, in the same transaction. */
type Queueing = {
	readonly waits: (tx: Tx, id: string) => Promise<boolean>;
	readonly put: (
		tx: Tx,
		work: { readonly id: string; readonly coordinator: CoordinatorId; readonly thread: "" } & Task,
	) => Promise<void>;
};

/** `SCHEDULE_MEMBERS` as a store serves them. */
type ScheduleMembers = Pick<Implementation<typeof QueueStore, Ctx<PiRoamPrincipal>>, keyof typeof SCHEDULE_MEMBERS>;

/** `SCHEDULE_MEMBERS` over the store `self`, and what else goes on with schedules in transactions of that store. */
export function schedulesIn(self: StoreSelf<PiRoamPrincipal>, { waits, put }: Queueing) {
	const schedules = self.table(Schedules);
	// Index `by_coordinator`.
	const of = ({ coordinator }: { coordinator: CoordinatorId }, order: "asc" | "desc" = "asc") =>
		query(Schedules)
			.where((row) => eq(row.coordinator, coordinator))
			.orderBy((row) => row.place, order);
	/** Whether `coordinator` has one with `id`. */
	const own = async (tx: Tx, { id, coordinator }: { readonly id: string; readonly coordinator: CoordinatorId }) =>
		(await tx.get(schedules, { id }))?.coordinator === coordinator;
	return {
		members: {
			schedules: self.queries(
				schedules,
				{ map: (row) => row, reads: LISTED },
				{ of: (args: { coordinator: CoordinatorId }) => of(args) },
			),
			schedule: async ({ id, coordinator }, ctx) => {
				const row = await schedules.get({ id }, ctx);
				if (row === undefined || row.coordinator !== coordinator) return null;
				const { place: _place, last: _last, ...whole } = row;
				return whole;
			},
			addSchedule: (added, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(schedules, of(added, "desc"), SCHEDULES_MAX);
					if (items.length === SCHEDULES_MAX) return false;
					tx.put(schedules, { ...added, place: (items[0]?.place ?? 0) + 1, last: "", thread: "" });
					return true;
				}, ctx),
			changeSchedule: ({ changes, ...one }, ctx) =>
				self.tx(async (tx) => {
					if (!(await own(tx, one))) return false;
					tx.update(schedules, { id: one.id }, changes);
					return true;
				}, ctx),
			dropSchedule: (one, ctx) =>
				self.tx(async (tx) => {
					if (!(await own(tx, one))) return false;
					tx.delete(schedules, { id: one.id });
					return true;
				}, ctx),
			dueSchedules: async ({ at }, ctx) => {
				// Index `by_next`.
				const due = query(Schedules)
					.where((row) => and(gt(row.next, 0), lte(row.next, at)))
					.orderBy((row) => row.next);
				const later = query(Schedules)
					.where((row) => gt(row.next, at))
					.orderBy((row) => row.next);
				const { items } = await schedules.page(due, DUE_MAX, ctx);
				return {
					due: items.map(({ brief: _brief, place: _place, last: _last, ...row }) => row),
					next: (await schedules.page(later, 1, ctx)).items[0]?.next ?? 0,
				};
			},
			runSchedule: ({ id, was, next, work }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(schedules, { id });
					if (row === undefined || row.next !== was) return false;
					const runs = work !== null && !(row.last !== "" && (await waits(tx, row.last)));
					if (runs) await put(tx, { ...work, coordinator: row.coordinator, thread: "" });
					if (next === 0) tx.delete(schedules, { id });
					else tx.update(schedules, { id }, { next, ...(runs ? { last: work.id } : {}) });
					return runs;
				}, ctx),
		} satisfies ScheduleMembers,
		/** The run that waited as `last` began `thread`. */
		began: (tx: Tx, last: string, thread: string) =>
			// Index `by_last`.
			tx.updateWhere(schedules, (row) => eq(row.last, last), { thread }),
		/** Forgets all of a Coordinator's. */
		clear: (tx: Tx, coordinator: CoordinatorId) =>
			tx.deleteWhere(schedules, (row) => eq(row.coordinator, coordinator)),
	};
}
