// The store of threads' pull requests (`PullStore`): one row per thread's own folder (`work-store.ts`), with what GitHub
// said last and when to ask next, and what is set or wrong about them per Coordinator. Tables of their own, beside the
// others.

import {
	and,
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
	ne,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, PullFacts, type PullState } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

/**
 * A thread's pull request as stored, by its folder's id: `number` 0 while none is known, `head` the branch it is of,
 * `next` when to ask about it (`NO_TIME`: not until its thread did more).
 */
const StoredPull = obj({
	id: str(),
	coordinator: CoordinatorId,
	next: EpochMs,
	session: SessionId,
	head: str(),
	...PullFacts,
});

/** A thread's pull request as stored (see `StoredPull`). */
export type StoredPull = Static<typeof StoredPull>;

/** Whether pull requests start as drafts, and what keeps `gh` from answering (see `WorkShown`). */
const StoredPullSettings = obj({ coordinator: CoordinatorId, drafts: bool(), trouble: str() });

const One = obj({ id: str() });
const Of = obj({ coordinator: CoordinatorId });

export const PullStore = coordinatorPlugin.local("pulls", {
	version: 1,
	params: {},
	members: {
		pulls: queries(StoredPull, {
			/** A Coordinator's threads' that there are, the newest threads' first. */
			of: Of,
			/** Those of some threads. */
			ofSessions: obj({ sessions: arr(str()) }),
			/** All to be asked about, the first due first. */
			due: obj({}),
		}),
		settings: queries(StoredPullSettings, { one: Of }),
		/** Has a thread's pull request asked about at `at`, whatever was planned. */
		ask: method(obj({ id: str(), coordinator: CoordinatorId, session: SessionId, at: EpochMs }), nul()),
		/**
		 * Keeps what GitHub said, of branch `head`, asked as planned for `asked`: a time planned meanwhile stays. `true` for
		 * one that was merged, until that is seen to (`settle`).
		 */
		answered: method(
			obj({ id: str(), asked: EpochMs, pull: union([obj(PullFacts), nul()]), head: str(), next: EpochMs }),
			bool(),
		),
		/** Its thread is done with, now that pull request `number` is merged: that is no news from now on. */
		settle: method(obj({ id: str(), number: int(), asked: EpochMs }), nul()),
		/** Nothing was heard: what is known stays, to be asked about at `next`. */
		later: method(obj({ id: str(), asked: EpochMs, next: EpochMs }), nul()),
		drop: method(One, nul()),
		forget: method(obj({ session: str() }), nul()),
		set: method(obj({ coordinator: CoordinatorId, drafts: opt(bool()), trouble: opt(str()) }), nul()),
		clear: method(Of, nul()),
	},
});

const Pulls = coordinatorPlugin.table("pulls", {
	version: 1,
	columns: {
		id: str(),
		coordinator: CoordinatorId,
		session: SessionId,
		next: EpochMs,
		head: str(),
		number: int(),
		url: str(),
		title: str(),
		state: str(),
		failed: int(),
		/** The number of the merged one its thread is done with. */
		settled: int(),
	},
	key: ["id"],
	indexes: { by_next: ["next", "id"], by_coordinator: ["coordinator", "session", "id"], by_session: ["session"] },
});

/** What is set and wrong where nothing is. */
export const NO_PULLS_SET = { drafts: false, trouble: "" };

const Settings = coordinatorPlugin.table("pull-settings", {
	version: 1,
	columns: { coordinator: CoordinatorId, drafts: bool(), trouble: str() },
	key: ["coordinator"],
	indexes: {},
});

/** What is known where there is no pull request. */
const NONE = { head: "", number: 0, url: "", title: "", state: "open", failed: 0 } as const;

/** Serves `PullStore` on `host`. */
export function servePullStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PullStore, (_params, self) => {
		const pulls = self.table(Pulls);
		const settings = self.table(Settings);
		/** When a row is asked about next that was asked as planned for `asked`: at `next`, but a time planned meanwhile stays. */
		const planned = (row: { readonly next: EpochMs }, asked: EpochMs, next: EpochMs) =>
			row.next === asked ? next : row.next;
		return {
			pulls: self.queries(
				pulls,
				// Cast: written by `answered` alone, whose schema checked it.
				{ map: ({ settled: _settled, ...row }) => ({ ...row, state: row.state as PullState }) },
				{
					// Index `by_coordinator`. A session's id begins with when it was made.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Pulls)
							.where((row) => and(eq(row.coordinator, coordinator), ne(row.number, 0)))
							.orderBy((row) => row.session, "desc")
							.orderBy((row) => row.id, "desc"),
					// Index `by_session`.
					ofSessions: ({ sessions }: { sessions: string[] }) =>
						// Casts: ids compared as the text they are.
						query(Pulls).where((row) => and(inArray(row.session, sessions as SessionId[]), ne(row.number, 0))),
					// Index `by_next`.
					due: (_args: Record<never, never>) =>
						query(Pulls)
							.where((row) => gt(row.next, NO_TIME))
							.orderBy((row) => row.next)
							.orderBy((row) => row.id),
				},
			),
			settings: self.queries(
				settings,
				{ map: (row) => row },
				{
					// The key.
					one: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Settings).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			ask: ({ id, coordinator, session, at }, ctx) =>
				self.tx(async (tx) => {
					const row = (await tx.get(pulls, { id })) ?? { id, ...NONE, settled: 0 };
					tx.put(pulls, { ...row, coordinator, session, next: at });
					return null;
				}, ctx),
			answered: ({ id, asked, pull, head, next }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(pulls, { id });
					if (row === undefined) return false;
					const isMerged = pull?.state === "merged";
					const isNews = isMerged && row.settled !== pull.number;
					const facts = pull === null ? NONE : { ...pull, head };
					tx.update(pulls, { id }, { ...facts, next: planned(row, asked, isMerged && !isNews ? NO_TIME : next) });
					return isNews;
				}, ctx),
			settle: ({ id, number, asked }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(pulls, { id });
					if (row !== undefined) tx.update(pulls, { id }, { settled: number, next: planned(row, asked, NO_TIME) });
					return null;
				}, ctx),
			later: ({ id, asked, next }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(pulls, { id });
					if (row !== undefined) tx.update(pulls, { id }, { next: planned(row, asked, next) });
					return null;
				}, ctx),
			drop: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(pulls, key);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(pulls, (row) => eq(row.session, session as SessionId));
					return null;
				}, ctx),
			set: ({ coordinator, ...changes }, ctx) =>
				self.tx(async (tx) => {
					const row = (await tx.get(settings, { coordinator })) ?? { coordinator, ...NO_PULLS_SET };
					tx.put(settings, { ...row, ...changes });
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(pulls, (row) => eq(row.coordinator, coordinator));
					tx.delete(settings, { coordinator });
					return null;
				}, ctx),
		};
	});
}
