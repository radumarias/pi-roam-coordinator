// The store of work that waits for room (`QueueStore`): what a Coordinator was asked to start or to tell a thread while
// as many threads worked as may, in the order it goes; and what the coordinator suggests, which waits there once someone
// starts it, and the schedules (`schedule-store.ts`), whose runs do. Tables of its own, beside the Coordinator's (`store.ts`).

import {
	and,
	arr,
	bool,
	type Ctx,
	eq,
	evolveTable,
	type FacetHost,
	gt,
	int,
	json,
	method,
	ne,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, Decide, SUGGESTED_MAX, Suggestion } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { SCHEDULE_MEMBERS, schedulesIn } from "./schedule-store.ts";
import { Task } from "./task.ts";

/**
 * Work that waits, the smallest `place` first, without its text, which may be long. `thread` is who hears it: `""` for a new thread until that is made;
 * then it goes on from there after a stop, `folder` the one it was planned with (`work-store.ts`). `sent`: it may have
 * been sent, under its id's name, so its text stays as it is. `why`: what kept it from starting though there was room,
 * `told` whether the coordinator knows.
 */
export const StoredQueued = obj({
	id: str(),
	coordinator: CoordinatorId,
	place: int(),
	thread: str(),
	folder: str(),
	title: Task.title,
	line: Task.line,
	model: Task.model,
	code: Task.code,
	repositories: Task.repositories,
	sent: bool(),
	why: str(),
	told: bool(),
});

/** Work that waits as stored (see `StoredQueued`). */
export type StoredQueued = Static<typeof StoredQueued>;

/** What the ids of news of threads' pull requests begin with (`following.ts`). */
const NEWS = "news-";

/** An id for news of a thread's pull request: another each time, as a thread hears what has the same name once. */
export const newsId = () => `${NEWS}${crypto.randomUUID().slice(0, 8)}`;

/** Whether what waits is such news: GitHub has it, too, so it is no work that must not be lost. */
export const isNews = (id: string) => id.startsWith(NEWS);

/** What the ids of new threads to be that only read begin with. */
const READS = "reads-";

/** An id for work that waits, `readOnly` where it is a new thread that only reads. */
export const workId = (readOnly = false) => `${readOnly ? READS : ""}${crypto.randomUUID().slice(0, 8)}`;

/** What the id of a look through the project for a setup begins with, which only reads (`advice.ts`). */
const EXPLORES = `${READS}setup-`;

/** An id for such a look that waits (see `workId`). */
export const exploreId = () => `${EXPLORES}${workId()}`;

/** Whether what waits is such a look. */
export const explores = (id: string) => id.startsWith(EXPLORES);

/** What the ids of schedules' runs begin with, after `READS` where that is there. */
const RUNS = "run-";

/** An id for a schedule's run that waits (see `workId`). */
export const runId = (readOnly: boolean) => `${readOnly ? READS : ""}${RUNS}${workId()}`;

/** Whether what waits is a schedule's run. */
const isRun = (id: string) => (onlyReads(id) ? id.slice(READS.length) : id).startsWith(RUNS);

/** Whether what waits is to be a thread that only reads. */
export const onlyReads = (id: string) => id.startsWith(READS);

/** A new thread to be that is suggested: its `id` is what it has in the queue once it is started (see `workId`). */
const Suggested = { id: str(), ...Task, readOnly: bool() };

const One = obj({ id: str() });
const OfCoordinator = obj({ coordinator: CoordinatorId });
const OneOf = obj({ id: str(), coordinator: CoordinatorId });

export const QueueStore = coordinatorPlugin.local("queue", {
	version: 1,
	params: {},
	members: {
		items: queries(StoredQueued, {
			/** A Coordinator's, in the order they go. */
			of: OfCoordinator,
		}),
		/** The Coordinators with work that waits. */
		waiting: method(obj({}), arr(CoordinatorId)),
		/** Puts work at the end, or its text to what waits for the same thread, which hears both at once; gives its id. */
		add: method(obj({ id: str(), coordinator: CoordinatorId, thread: str(), ...Task }), str()),
		/** Has news of a thread's pull request wait, at the end or in place of what it said; `false` where it is being sent. */
		put: method(obj({ id: str(), coordinator: CoordinatorId, thread: str(), ...Task }), bool()),
		/** What its thread is to hear; `""` where it is gone. */
		text: method(One, str()),
		/** It is being sent. */
		sending: method(One, nul()),
		/** Its thread was made. */
		made: method(obj({ id: str(), thread: str(), folder: str() }), nul()),
		/** Why it didn't start; `""` while it only lacks room. */
		held: method(obj({ id: str(), why: str() }), nul()),
		/** The coordinator knows that it didn't start. */
		told: method(One, nul()),
		/** Puts it before all others, with what its thread hears before it, to be tried at once; `false` where it is gone. */
		first: method(OneOf, bool()),
		/** Takes it out; `false` where it is gone. */
		remove: method(OneOf, bool()),
		/** Takes out what waits for a thread, of one Coordinator or of all; `false` for nothing. */
		forget: method(obj({ thread: str(), coordinator: opt(CoordinatorId) }), bool()),
		/** What a Coordinator suggests, in its order, without the texts. */
		suggested: queries(Suggestion, { of: OfCoordinator }),
		/** Suggests all of `tasks`, after the others; `false`, and none, where that would be too many. */
		suggest: method(obj({ coordinator: CoordinatorId, tasks: arr(obj(Suggested)) }), bool()),
		/** Has those of `ids` that are suggested still wait at the end, in their order, or drops them; `false` for none. */
		decide: method(obj({ coordinator: CoordinatorId, ids: arr(str()), to: Decide.to }), bool()),
		...SCHEDULE_MEMBERS,
		/** Forgets all of it. */
		clear: method(OfCoordinator, nul()),
	},
});

const QueueV1 = coordinatorPlugin.table("queue", {
	version: 1,
	columns: {
		id: str(),
		coordinator: CoordinatorId,
		place: int(),
		thread: str(),
		folder: str(),
		title: str(),
		text: str(),
		line: str(),
		model: json(Task.model, { version: 1 }),
		code: bool(),
		sent: bool(),
		why: str(),
		told: bool(),
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "place"], by_thread: ["thread"] },
});

/** The repositories a new thread works in; none in rows from before there were any. */
const Named = opt(json(Task.repositories, { version: 1 }));

/** Version 2: those. */
const Queue = evolveTable(QueueV1, (table) => table.add("repositories", Named));

const { repositories: _repositories, ...SuggestedFirst } = Suggested;

const SuggestionsV1 = coordinatorPlugin.table("suggested", {
	version: 1,
	columns: {
		...SuggestedFirst,
		model: json(Task.model, { version: 1 }),
		coordinator: CoordinatorId,
		place: int(),
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "place"] },
});

/** Version 2: those (see `Named`). */
const Suggestions = evolveTable(SuggestionsV1, (table) => table.add("repositories", Named));

/** The columns of `StoredQueued`: all but the text. */
const LISTED = [
	"id",
	"coordinator",
	"place",
	"thread",
	"folder",
	"title",
	"line",
	"model",
	"code",
	"repositories",
	"sent",
	"why",
	"told",
] as const;

/** Serves `QueueStore` on `host`. */
export function serveQueueStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(QueueStore, (_params, self) => {
		const queue = self.table(Queue);
		const suggested = self.table(Suggestions);
		// Index `by_coordinator`.
		const inOrder = ({ coordinator }: { coordinator: CoordinatorId }, order: "asc" | "desc" = "asc") =>
			query(Queue)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.place, order);
		// Index `by_thread`.
		const ofThread = (thread: string) => query(Queue).where((row) => and(eq(row.thread, thread), ne(row.thread, "")));
		// Index `by_coordinator`.
		const suggestedBy = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Suggestions)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.place);
		/** Changes the one with `id`; nothing where it is gone. */
		const change = (id: string, changes: Partial<StoredQueued>, ctx: Ctx<PiRoamPrincipal>) =>
			self.tx(async (tx) => {
				tx.update(queue, { id }, changes);
				return null;
			}, ctx);
		type Added = { readonly id: string; readonly coordinator: CoordinatorId; readonly thread: string } & Task;
		/** Puts all of `added`, one Coordinator's, behind all others: at once, as a read doesn't see what was just put. */
		const atEnd = async (tx: Tx, ...added: readonly Added[]) => {
			const [first] = added;
			if (first === undefined) return;
			const after = ((await tx.page(queue, inOrder(first, "desc"), 1)).items[0]?.place ?? 0) + 1;
			for (const [at, one] of added.entries())
				tx.put(queue, { ...one, place: after + at, folder: "", sent: false, why: "", told: false });
		};
		const schedules = schedulesIn(self, {
			waits: async (tx, id) => (await tx.get(queue, { id }))?.thread === "",
			hears: async (tx, thread) => (await tx.page(queue, ofThread(thread), 1)).items.length > 0,
			drop: (tx, id) => tx.delete(queue, { id }),
			swap: async (tx, id, work) => {
				const row = await tx.get(queue, { id });
				tx.delete(queue, { id });
				// Under its own id: that says whether it only reads, and what keeps this one from starting is told anew.
				tx.put(queue, { ...row!, ...work, why: "", told: false });
			},
			put: atEnd,
		});
		return {
			...schedules.members,
			items: self.queries(
				queue,
				{ map: ({ repositories = [], ...row }) => ({ ...row, repositories }), reads: LISTED },
				{ of: (args: { coordinator: CoordinatorId }) => inOrder(args) },
			),
			waiting: async (_args, ctx) => {
				// Index `by_coordinator`, one row of each: the texts of all may be long.
				const found: CoordinatorId[] = [];
				for (;;) {
					const last = found.at(-1);
					const next = query(Queue)
						.where((row) => (last === undefined ? ne(row.id, "") : gt(row.coordinator, last)))
						.orderBy((row) => row.coordinator);
					const [one] = (await queue.page(next, 1, ctx)).items;
					if (one === undefined) return found;
					found.push(one.coordinator);
				}
			},
			add: (added, ctx) =>
				self.tx(async (tx) => {
					for await (const waits of tx.rows(queue, ofThread(added.thread)))
						if (waits.coordinator === added.coordinator && !waits.sent && !isNews(waits.id)) {
							tx.update(queue, { id: waits.id }, { text: `${waits.text}\n\n${added.text}` });
							return waits.id;
						}
					await atEnd(tx, added);
					return added.id;
				}, ctx),
			put: (added, ctx) =>
				self.tx(async (tx) => {
					const { id, text, line } = added;
					const waits = await tx.get(queue, { id });
					if (waits?.sent === true) return false;
					if (waits === undefined) await atEnd(tx, added);
					else tx.update(queue, { id }, { text, line });
					return true;
				}, ctx),
			text: async ({ id }, ctx) => (await queue.get({ id }, ctx))?.text ?? "",
			sending: ({ id }, ctx) => change(id, { sent: true }, ctx),
			made: ({ id, thread, folder }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(queue, { id });
					if (row === undefined) return null;
					tx.update(queue, { id }, { thread, folder, sent: true });
					if (isRun(id)) schedules.began(tx, id, thread, row.coordinator);
					return null;
				}, ctx),
			held: ({ id, why }, ctx) => change(id, { why }, ctx),
			told: ({ id }, ctx) => change(id, { told: true }, ctx),
			first: ({ id, coordinator }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(queue, { id });
					if (row?.coordinator !== coordinator) return false;
					const [front] = (await tx.page(queue, inOrder({ coordinator }), 1)).items;
					const before: { readonly id: string; readonly place: number }[] = [];
					for await (const one of tx.rows(queue, ofThread(row.thread)))
						if (one.coordinator === coordinator && one.place < row.place) before.push(one);
					const moved = [...before.sort((a, b) => a.place - b.place), row];
					for (const [at, one] of moved.entries())
						tx.update(queue, { id: one.id }, { place: front!.place - moved.length + at, why: "" });
					return true;
				}, ctx),
			remove: ({ id, coordinator }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(queue, { id }))?.coordinator !== coordinator) return false;
					tx.delete(queue, { id });
					return true;
				}, ctx),
			forget: ({ thread, coordinator }, ctx) =>
				self.tx(async (tx) => {
					if (coordinator === undefined) schedules.forget(tx, thread);
					let any = false;
					for await (const waits of tx.rows(queue, ofThread(thread)))
						if (coordinator === undefined || waits.coordinator === coordinator) {
							tx.delete(queue, { id: waits.id });
							any = true;
						}
					return any;
				}, ctx),
			suggested: self.queries(
				suggested,
				{
					map: ({ id, title, line, readOnly }) => ({ id, title, line, readOnly }),
					reads: ["id", "title", "line", "readOnly"],
				},
				{ of: (args: { coordinator: CoordinatorId }) => suggestedBy(args) },
			),
			suggest: ({ coordinator, tasks }, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(suggested, suggestedBy({ coordinator }), SUGGESTED_MAX);
					if (items.length + tasks.length > SUGGESTED_MAX) return false;
					const after = (items.at(-1)?.place ?? 0) + 1;
					for (const [at, task] of tasks.entries()) tx.put(suggested, { ...task, coordinator, place: after + at });
					return true;
				}, ctx),
			decide: ({ coordinator, ids, to }, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(suggested, suggestedBy({ coordinator }), SUGGESTED_MAX);
					const chosen = items.filter(({ id }) => ids.includes(id));
					const tasks = chosen.map(({ place: _place, readOnly: _readOnly, repositories = [], ...task }) => ({
						...task,
						repositories,
						thread: "",
					}));
					if (to === "start") await atEnd(tx, ...tasks);
					for (const { id } of chosen) tx.delete(suggested, { id });
					return chosen.length > 0;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(queue, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(suggested, (row) => eq(row.coordinator, coordinator));
					schedules.clear(tx, coordinator);
					return null;
				}, ctx),
		};
	});
}
