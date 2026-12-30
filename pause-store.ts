// The store of which Coordinators have all work paused (`PauseStore`), since when, and which threads that stopped: those
// are told to go on afterwards. A table of its own, beside the others.

import {
	and,
	arr,
	EpochMs,
	eq,
	type FacetHost,
	method,
	ne,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });

export const PauseStore = coordinatorPlugin.local("pause", {
	version: 1,
	params: {},
	members: {
		/** Since when a Coordinator's work is paused: one row, or none. */
		pauses: queries(obj({ at: EpochMs }), { of: Of }),
		/** The same, `null` while it isn't. */
		at: method(Of, union([EpochMs, nul()])),
		/** It is paused; since the first time where it was already. */
		pause: method(obj({ coordinator: CoordinatorId, at: EpochMs }), nul()),
		/** The pause stopped a thread. */
		stopped: method(obj({ coordinator: CoordinatorId, session: SessionId }), nul()),
		/** Those it stopped. */
		sessions: method(Of, arr(SessionId)),
		/** It goes on: forgets the pause and what it stopped. */
		resume: method(Of, nul()),
		/** Forgets a deleted session. */
		forget: method(obj({ session: SessionId }), nul()),
		clear: method(Of, nul()),
	},
});

/** The row of the pause itself has no session. */
const PAUSE = "";

const Paused = coordinatorPlugin.table("paused", {
	version: 1,
	columns: { coordinator: CoordinatorId, session: str(), at: EpochMs },
	key: ["coordinator", "session"],
	indexes: { by_session: ["session"] },
});

/** Serves `PauseStore` on `host`. */
export function servePauseStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PauseStore, (_params, self) => {
		const paused = self.table(Paused);
		const itself = (coordinator: CoordinatorId) => ({ coordinator, session: PAUSE });
		const clear = ({ coordinator }: { readonly coordinator: CoordinatorId }, ctx: Parameters<typeof self.tx>[1]) =>
			self.tx(async (tx) => {
				tx.deleteWhere(paused, (row) => eq(row.coordinator, coordinator));
				return null;
			}, ctx);
		return {
			pauses: self.queries(
				paused,
				{ map: ({ at }) => ({ at }), reads: ["at"] },
				{
					// The key.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Paused).where((row) => and(eq(row.coordinator, coordinator), eq(row.session, PAUSE))),
				},
			),
			at: async ({ coordinator }, ctx) => (await paused.get(itself(coordinator), ctx))?.at ?? null,
			pause: ({ coordinator, at }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(paused, itself(coordinator))) === undefined)
						tx.put(paused, { ...itself(coordinator), at });
					return null;
				}, ctx),
			stopped: ({ coordinator, session }, ctx) =>
				self.tx(async (tx) => {
					const pause = await tx.get(paused, itself(coordinator));
					if (pause !== undefined) tx.put(paused, { coordinator, session, at: pause.at });
					return null;
				}, ctx),
			sessions: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					const found: SessionId[] = [];
					const theirs = query(Paused).where((row) =>
						and(eq(row.coordinator, coordinator), ne(row.session, PAUSE)),
					);
					// Cast: `stopped` alone writes them, whose schema checked it.
					for await (const { session } of tx.rows(paused, theirs)) found.push(session as SessionId);
					return found;
				}, ctx),
			resume: clear,
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(paused, (row) => eq(row.session, session));
					return null;
				}, ctx),
			clear,
		};
	});
}
