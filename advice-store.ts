// The store of what a thread proposes for a workspace's setup (`AdviceStore`), until people settle it, and which thread
// was asked to (`advice.ts`). The first tasks it proposes are suggestions like the coordinator's (`queue-store.ts`).
// Tables of its own, beside the others.

import {
	and,
	arr,
	bool,
	eq,
	type FacetHost,
	inArray,
	json,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { Advice, AdviceFacts, CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = obj({ coordinator: CoordinatorId, id: str() });

/** The work a thread was asked with, by its id in the queue, and that thread (`""` until it is made). */
const Asked = obj({ work: str(), thread: str() });

const { id: _, ...Said } = AdviceFacts;

export const AdviceStore = coordinatorPlugin.local("advice", {
	version: 1,
	params: {},
	members: {
		/** A Coordinator's, in the order it was proposed. */
		advice: queries(Advice, { of: Of }),
		one: method(One, union([Advice, nul()])),
		/** Keeps `advice` in place of all that is there. */
		put: method(obj({ coordinator: CoordinatorId, advice: arr(obj(Said)) }), nul()),
		/** Keeps again what was dropped, in its place. */
		keep: method(obj({ coordinator: CoordinatorId, advice: Advice }), nul()),
		/** Drops one; `false` where it is gone. */
		drop: method(One, bool()),
		/** A Coordinator's among `sessions` that was asked last. */
		asked: queries(Asked, { ofSessions: obj({ coordinator: CoordinatorId, sessions: arr(str()) }) }),
		/** What was asked for last. */
		last: method(Of, union([Asked, nul()])),
		/** A thread is to be asked with `work`. */
		ask: method(obj({ coordinator: CoordinatorId, work: str() }), nul()),
		/** The thread for `work` was made; nothing where that isn't what was asked for last. */
		made: method(obj({ coordinator: CoordinatorId, work: str(), thread: SessionId }), nul()),
		clear: method(Of, nul()),
	},
});

const Proposed = coordinatorPlugin.table("setup-advice", {
	version: 1,
	columns: {
		coordinator: CoordinatorId,
		/** In the order it was proposed. */
		id: str(),
		kind: str<Advice["kind"]>(),
		title: str(),
		text: str(),
		when: json(AdviceFacts.when, { version: 1 }),
		zone: str(),
		readOnly: bool(),
	},
	key: ["coordinator", "id"],
	indexes: {},
});

const Explorers = coordinatorPlugin.table("setup-asked", {
	version: 1,
	columns: { coordinator: CoordinatorId, work: str(), thread: str() },
	key: ["coordinator"],
	indexes: {},
});

/** Serves `AdviceStore` on `host`. */
export function serveAdviceStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AdviceStore, (_params, self) => {
		const advice = self.table(Proposed);
		const explorers = self.table(Explorers);
		return {
			advice: self.queries(
				advice,
				{ map: ({ coordinator: _, ...row }) => row },
				{
					// The key.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Proposed)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.id),
				},
			),
			one: async (key, ctx) => {
				const row = await advice.get(key, ctx);
				if (row === undefined) return null;
				const { coordinator: _, ...one } = row;
				return one;
			},
			put: ({ coordinator, advice: all }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(advice, (row) => eq(row.coordinator, coordinator));
					for (const one of all) tx.put(advice, { coordinator, id: uuidv7(), ...one });
					return null;
				}, ctx),
			keep: ({ coordinator, advice: one }, ctx) =>
				self.tx(async (tx) => {
					tx.put(advice, { coordinator, ...one });
					return null;
				}, ctx),
			drop: (key, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(advice, key)) === undefined) return false;
					tx.delete(advice, key);
					return true;
				}, ctx),
			asked: self.queries(
				explorers,
				{ map: ({ work, thread }) => ({ work, thread }) },
				{
					// The key.
					ofSessions: ({ coordinator, sessions }: { coordinator: CoordinatorId; sessions: string[] }) =>
						query(Explorers).where((row) =>
							and(
								eq(row.coordinator, coordinator),
								inArray(
									row.thread,
									sessions.filter((session) => session !== ""),
								),
							),
						),
				},
			),
			last: async (key, ctx) => {
				const row = await explorers.get(key, ctx);
				return row === undefined ? null : { work: row.work, thread: row.thread };
			},
			ask: (asked, ctx) =>
				self.tx(async (tx) => {
					tx.put(explorers, { ...asked, thread: "" });
					return null;
				}, ctx),
			made: ({ coordinator, work, thread }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(explorers, { coordinator }))?.work === work)
						tx.update(explorers, { coordinator }, { thread });
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(advice, (row) => eq(row.coordinator, coordinator));
					tx.delete(explorers, { coordinator });
					return null;
				}, ctx),
		};
	});
}
