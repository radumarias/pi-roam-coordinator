// The store of the sessions of coordinated workspaces whose last run failed on their model's usage limit (`LimitStore`):
// when each is tried again (`limits.ts`). A table of its own, beside the others.

import {
	and,
	arr,
	bool,
	EpochMs,
	eq,
	type FacetHost,
	gt,
	int,
	lte,
	method,
	NO_TIME,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	union,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, Limited } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = { coordinator: CoordinatorId };
const One = { session: SessionId };

/** How often in a row it was tried or is to be, and when next; `NO_TIME`: it is being tried. */
const Tried = { tries: int(), at: EpochMs };

export const LimitStore = coordinatorPlugin.local("limit", {
	version: 1,
	params: {},
	members: {
		/** Those of a Coordinator that wait, the next first. */
		limits: queries(Limited, { waiting: obj(Of) }),
		of: method(obj(One), union([obj(Tried), nul()])),
		/** A session's run failed on a limit: it is tried again `at` then. */
		put: method(obj({ ...Of, ...One, ...Tried }), nul()),
		/** Those that are due, and when the next after them is (`NO_TIME`: there is none). */
		due: method(obj({ at: EpochMs }), obj({ due: arr(obj({ ...Of, ...One })), next: EpochMs })),
		/** One was told to go on: what comes of that says more. */
		tried: method(obj(One), nul()),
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
					waiting: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Limits)
							.where((row) => and(eq(row.coordinator, coordinator), gt(row.at, NO_TIME)))
							.orderBy((row) => row.at),
				},
			),
			of: async (key, ctx) => {
				const row = await limits.get(key, ctx);
				return row === undefined ? null : { tries: row.tries, at: row.at };
			},
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(limits, row);
					return null;
				}, ctx),
			due: async ({ at }, ctx) => {
				const due = query(Limits)
					.where((row) => and(gt(row.at, NO_TIME), lte(row.at, at)))
					.orderBy((row) => row.at);
				const later = query(Limits)
					.where((row) => gt(row.at, at))
					.orderBy((row) => row.at);
				const found: { coordinator: CoordinatorId; session: SessionId }[] = [];
				for await (const { coordinator, session } of limits.rows(due, ctx)) found.push({ coordinator, session });
				return { due: found, next: (await limits.page(later, 1, ctx)).items[0]?.at ?? NO_TIME };
			},
			tried: (key, ctx) =>
				self.tx(async (tx) => {
					tx.update(limits, key, { at: NO_TIME });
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
