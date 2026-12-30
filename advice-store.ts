// The store of what a thread proposes for a workspace's setup (`AdviceStore`), until people settle it, and which threads
// were asked to (`advice.ts`). Tables of
// its own, beside the others.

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

const Thread = obj({ session: SessionId });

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
		/** Drops one; `false` where it is gone. */
		drop: method(One, bool()),
		/** Those among some threads that were asked for a setup: what they read then stays with them. */
		explorers: queries(Thread, { ofSessions: obj({ coordinator: CoordinatorId, sessions: arr(str()) }) }),
		/** A thread was made to look for one. */
		explored: method(obj({ coordinator: CoordinatorId, session: SessionId }), nul()),
		/** It is deleted. */
		forget: method(Thread, nul()),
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
	columns: { session: SessionId, coordinator: CoordinatorId },
	key: ["session"],
	indexes: { by_coordinator: ["coordinator", "session"] },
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
			drop: (key, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(advice, key)) === undefined) return false;
					tx.delete(advice, key);
					return true;
				}, ctx),
			explorers: self.queries(
				explorers,
				{ map: ({ session }) => ({ session }) },
				{
					// The key. Cast: ids compared as the text they are.
					ofSessions: ({ coordinator, sessions }: { coordinator: CoordinatorId; sessions: string[] }) =>
						query(Explorers).where((row) =>
							and(inArray(row.session, sessions as SessionId[]), eq(row.coordinator, coordinator)),
						),
				},
			),
			explored: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(explorers, row);
					return null;
				}, ctx),
			forget: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(explorers, key);
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(advice, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(explorers, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
