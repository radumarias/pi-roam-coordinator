// The store of work that waits for room (`QueueStore`): what a Coordinator was asked to start or to tell a thread while
// as many threads worked as may, in the order it goes. A table of its own, beside the Coordinator's (`store.ts`).

import {
	and,
	bool,
	EpochMs,
	eq,
	type FacetHost,
	int,
	json,
	method,
	ne,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

/**
 * A new thread to be: its name, what it hears first, the line it shows until it has one of its own, its model where one
 * was asked for, and whether it changes code.
 */
export const Task = { title: str(), text: str(), line: str(), model: union([ModelChoice, nul()]), code: bool() };

/** A new thread to be (see `Task`). */
export type Task = {
	readonly title: string;
	readonly text: string;
	readonly line: string;
	readonly model: ModelChoice | null;
	readonly code: boolean;
};

/**
 * Work that waits, the smallest `place` first. `thread` is who hears `text`: `""` for a new thread until that is made;
 * then it goes on from there after a stop, `folder` the one it was planned with (`work-store.ts`). `why`: what kept it
 * from starting though there was room.
 */
export const StoredQueued = obj({
	id: str(),
	coordinator: CoordinatorId,
	place: int(),
	thread: str(),
	folder: str(),
	...Task,
	why: str(),
	at: EpochMs,
});

/** Work that waits as stored (see `StoredQueued`). */
export type StoredQueued = Static<typeof StoredQueued>;

const One = obj({ id: str() });

export const QueueStore = coordinatorPlugin.local("queue", {
	version: 1,
	params: {},
	members: {
		items: queries(StoredQueued, {
			one: One,
			/** A Coordinator's, in the order they go. */
			of: obj({ coordinator: CoordinatorId }),
			/** What waits to be told a thread. */
			ofThread: obj({ thread: str() }),
			all: obj({}),
		}),
		/** Puts work at the end; gives how much is before it. */
		add: method(obj({ id: str(), coordinator: CoordinatorId, thread: str(), ...Task, at: EpochMs }), int()),
		/** More for the same thread: it hears both at once. */
		append: method(obj({ id: str(), text: str() }), nul()),
		/** Its thread was made. */
		made: method(obj({ id: str(), thread: str(), folder: str() }), nul()),
		/** Why it didn't start. */
		held: method(obj({ id: str(), why: str() }), nul()),
		/** Puts it before all others; `false` where it is gone. */
		first: method(One, bool()),
		/** Takes it out; `false` where it is gone. */
		remove: method(One, bool()),
		/** Takes out what was to be told a thread; `false` for nothing. */
		forget: method(obj({ thread: str() }), bool()),
		clear: method(obj({ coordinator: CoordinatorId }), nul()),
	},
});

const Queue = coordinatorPlugin.table("queue", {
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
		why: str(),
		at: EpochMs,
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "place"], by_thread: ["thread"] },
});

/** Serves `QueueStore` on `host`. */
export function serveQueueStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(QueueStore, (_params, self) => {
		const queue = self.table(Queue);
		// Index `by_coordinator`.
		const inOrder = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Queue)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.place);
		// Index `by_thread`.
		const ofThread = ({ thread }: { thread: string }) =>
			query(Queue).where((row) => and(eq(row.thread, thread), ne(row.thread, "")));
		return {
			items: self.queries(
				queue,
				{ map: (row) => row },
				{
					// The key.
					one: ({ id }: { id: string }) => query(Queue).where((row) => eq(row.id, id)),
					of: inOrder,
					ofThread,
					all: (_args: Record<never, never>) => query(Queue).orderBy((row) => row.id),
				},
			),
			add: (row, ctx) =>
				self.tx(async (tx) => {
					let [before, last] = [0, 0];
					for await (const { place } of tx.rows(queue, inOrder(row))) [before, last] = [before + 1, place];
					tx.put(queue, { ...row, place: last + 1, folder: "", why: "" });
					return before;
				}, ctx),
			append: ({ id, text }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(queue, { id });
					if (row !== undefined) tx.update(queue, { id }, { text: `${row.text}\n\n${text}` });
					return null;
				}, ctx),
			made: ({ id, thread, folder }, ctx) =>
				self.tx(async (tx) => {
					tx.update(queue, { id }, { thread, folder });
					return null;
				}, ctx),
			held: ({ id, why }, ctx) =>
				self.tx(async (tx) => {
					tx.update(queue, { id }, { why });
					return null;
				}, ctx),
			first: ({ id }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(queue, { id });
					if (row === undefined) return false;
					const [first] = (await tx.page(queue, inOrder(row), 1)).items;
					if (first !== undefined && first.id !== id) tx.update(queue, { id }, { place: first.place - 1 });
					return true;
				}, ctx),
			remove: ({ id }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(queue, { id })) === undefined) return false;
					tx.delete(queue, { id });
					return true;
				}, ctx),
			forget: ({ thread }, ctx) =>
				self.tx(async (tx) => {
					const any = (await tx.page(queue, ofThread({ thread }), 1)).items.length > 0;
					if (any) tx.deleteWhere(queue, (row) => eq(row.thread, thread));
					return any;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(queue, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
