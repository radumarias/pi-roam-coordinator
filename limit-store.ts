// The store of the sessions of coordinated workspaces whose last run failed on their model's usage limit (`LimitStore`):
// when each is tried again (`limits.ts`). A table of its own, beside the others.

import {
	arr,
	bool,
	EpochMs,
	eq,
	type FacetHost,
	gt,
	inArray,
	int,
	method,
	NO_TIME,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, Limited } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = { coordinator: CoordinatorId };
const One = { session: SessionId };

/** How often in a row it was tried or is to be, and when next; `NO_TIME`: it was told to go on. */
const Tried = { tries: int(), at: EpochMs };

export const LimitStore = coordinatorPlugin.local("limit", {
	version: 1,
	params: {},
	members: {
		/** Those of a Coordinator that go on by themselves, the ones told to first, then the next. */
		limits: queries(Limited, { of: obj(Of) }),
		of: method(obj(One), union([obj({ ...Of, ...Tried }), nul()])),
		/** Those among some sessions, whosever they are. */
		rows: queries(obj({ ...One, ...Of, ...Tried }), { ofSessions: obj({ sessions: arr(str()) }) }),
		/** A session's run failed on a limit: it is tried again `at` then. */
		put: method(obj({ ...Of, ...One, ...Tried }), nul()),
		/** Those that are due, and when the next after them is (`NO_TIME`: there is none). */
		due: method(obj({ at: EpochMs }), obj({ due: arr(obj({ ...Of, ...One })), next: EpochMs })),
		/** Changes when one is next, and whose it is, unless that is another time than `from` by now. */
		move: method(obj({ ...One, coordinator: opt(CoordinatorId), from: EpochMs, to: EpochMs }), nul()),
		/** One's run came to something else, or it isn't to go on; whether it still waited. */
		forget: method(obj(One), bool()),
		clear: method(obj(Of), nul()),
	},
});

const Limits = coordinatorPlugin.table("usage-limit", {
	version: 1,
	columns: { ...One, ...Of, ...Tried },
	key: ["session"],
	indexes: { by_at: ["at"], by_coordinator: ["coordinator", "at"] },
});

/** Serves `LimitStore` on `host`. */
export function serveLimitStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LimitStore, (_params, self) => {
		const limits = self.table(Limits);
		return {
			limits: self.queries(
				limits,
				{ map: ({ session, at }) => ({ session, at }) },
				{
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Limits)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.at),
				},
			),
			rows: self.queries(
				limits,
				{ map: (row) => row },
				{
					// The key. Cast: ids compared as the text they are.
					ofSessions: ({ sessions }: { sessions: string[] }) =>
						query(Limits).where((row) => inArray(row.session, sessions as SessionId[])),
				},
			),
			of: async (key, ctx) => {
				const row = await limits.get(key, ctx);
				return row === undefined ? null : { coordinator: row.coordinator, tries: row.tries, at: row.at };
			},
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(limits, row);
					return null;
				}, ctx),
			due: async ({ at }, ctx) => {
				const waiting = query(Limits)
					.where((row) => gt(row.at, NO_TIME))
					.orderBy((row) => row.at);
				const due: { coordinator: CoordinatorId; session: SessionId }[] = [];
				for await (const row of limits.rows(waiting, ctx)) {
					if (row.at > at) return { due, next: row.at };
					due.push({ coordinator: row.coordinator, session: row.session });
				}
				return { due, next: NO_TIME };
			},
			move: ({ session, coordinator, from, to }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(limits, { session });
					if (row?.at === from) tx.put(limits, { ...row, coordinator: coordinator ?? row.coordinator, at: to });
					return null;
				}, ctx),
			forget: (key, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(limits, key);
					if (row === undefined) return false;
					tx.delete(limits, key);
					return row.at !== NO_TIME;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(limits, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
