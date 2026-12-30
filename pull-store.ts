// The store of threads' pull requests (`PullStore`): one row per thread's own folder (`work-store.ts`), with what GitHub
// said last and when to ask next, and what is set or wrong about them per Coordinator. Tables of their own, beside the
// others.

import {
	and,
	arr,
	bool,
	EpochMs,
	eq,
	evolveTable,
	type FacetHost,
	gt,
	inArray,
	int,
	method,
	NO_TIME,
	ne,
	nul,
	obj,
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
 * A thread's pull request as stored, by its folder's id: `number` 0 while none is known, `commit` its last one (`""`:
 * not known), `head` the branch it is of,
 * `remote` where that is, as the repository names it or its address (`""`: where work goes), `next` when to ask about it (`NO_TIME`: not until its thread did more), `trouble` what is in the way of that (`""`:
 * nothing), `isSettled` whether this one is merged and that was seen to, `settledAt` when its thread was done with then
 * (`NO_TIME`: it wasn't).
 */
const StoredPull = obj({
	id: str(),
	coordinator: CoordinatorId,
	next: EpochMs,
	session: SessionId,
	commit: str(),
	head: str(),
	remote: str(),
	trouble: str(),
	isSettled: bool(),
	settledAt: EpochMs,
	...PullFacts,
});

/** A thread's pull request as stored (see `StoredPull`). */
export type StoredPull = Static<typeof StoredPull>;

/** Whether pull requests start as drafts (see `WorkShown`). */
const StoredPullSettings = obj({ coordinator: CoordinatorId, drafts: bool() });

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
			/** A Coordinator's threads' there is trouble with. */
			troubled: Of,
			/** All to be asked about, the first due first. */
			due: obj({}),
		}),
		settings: queries(StoredPullSettings, { one: Of }),
		/**
		 * Has a thread's pull request asked about at `at`, whatever was planned. `opened`: people just opened the thread
		 * again; that the pull request was merged before is no news then.
		 */
		ask: method(
			obj({ id: str(), coordinator: CoordinatorId, session: SessionId, at: EpochMs, opened: bool() }),
			nul(),
		),
		/**
		 * Keeps what GitHub said, of branch `head`, asked as planned for `asked`: a time planned meanwhile stays. `true` for
		 * one that was merged, until that is seen to (`settle`).
		 */
		answered: method(
			obj({
				id: str(),
				asked: EpochMs,
				pull: union([obj(PullFacts), nul()]),
				commit: str(),
				head: str(),
				remote: str(),
				next: EpochMs,
			}),
			bool(),
		),
		/** Its thread is done with `at`, now that the pull request at `url` is merged: that is no news from now on. */
		settle: method(obj({ id: str(), url: str(), asked: EpochMs, at: EpochMs }), nul()),
		/** Nothing was heard, for `trouble` where that is to be seen to: what is known stays, to be asked about at `next`. */
		later: method(obj({ id: str(), asked: EpochMs, next: EpochMs, trouble: str() }), nul()),
		drop: method(One, nul()),
		forget: method(obj({ session: str() }), nul()),
		set: method(obj({ coordinator: CoordinatorId, drafts: bool() }), nul()),
		clear: method(Of, nul()),
	},
});

const PullsV1 = coordinatorPlugin.table("pulls", {
	version: 1,
	columns: {
		id: str(),
		coordinator: CoordinatorId,
		session: SessionId,
		next: EpochMs,
		head: str(),
		remote: str(),
		trouble: str(),
		number: int(),
		url: str(),
		title: str(),
		state: str(),
		failed: int(),
		opened: bool(),
		/** The address of the merged one that was seen to. */
		settled: str(),
		settledAt: EpochMs,
	},
	key: ["id"],
	indexes: { by_next: ["next", "id"], by_coordinator: ["coordinator", "session", "id"], by_session: ["session"] },
});

/** Version 2: its last commit. */
const Pulls = evolveTable(PullsV1, (table) => table.add("commit", str({ default: "" })));

/** What is set where nothing is. */
export const NO_PULLS_SET = { drafts: false };

const Settings = coordinatorPlugin.table("pull-settings", {
	version: 1,
	columns: { coordinator: CoordinatorId, drafts: bool() },
	key: ["coordinator"],
	indexes: {},
});

/** What is known where there is no pull request. */
const NONE = { commit: "", head: "", remote: "", number: 0, url: "", title: "", state: "open", failed: 0 } as const;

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
				{
					map: ({ settled, settledAt, opened: _opened, ...row }) => {
						const isSettled = row.number !== 0 && settled === row.url;
						return {
							...row,
							state: row.state as PullState,
							isSettled,
							settledAt: isSettled ? settledAt : NO_TIME,
						};
					},
				},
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
					// Index `by_coordinator`.
					troubled: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Pulls).where((row) => and(eq(row.coordinator, coordinator), ne(row.trouble, ""))),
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
			ask: ({ id, coordinator, session, at, opened }, ctx) =>
				self.tx(async (tx) => {
					const row = (await tx.get(pulls, { id })) ?? {
						id,
						...NONE,
						trouble: "",
						settled: "",
						settledAt: NO_TIME,
						opened: false,
					};
					// Until something is heard: it may have been merged before.
					tx.put(pulls, { ...row, coordinator, session, next: at, opened: opened || row.opened });
					return null;
				}, ctx),
			answered: ({ id, asked, pull, commit, head, remote, next }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(pulls, { id });
					if (row === undefined) return false;
					const isNews = pull?.state === "merged" && row.settled !== pull.url;
					const facts = pull === null ? NONE : { ...pull, commit, head, remote };
					const seen = isNews && row.opened ? { settled: pull.url, settledAt: NO_TIME } : {};
					tx.update(
						pulls,
						{ id },
						{ ...facts, ...seen, trouble: "", opened: false, next: planned(row, asked, next) },
					);
					return isNews && !row.opened;
				}, ctx),
			settle: ({ id, url, asked, at }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(pulls, { id });
					if (row !== undefined)
						tx.update(pulls, { id }, { settled: url, settledAt: at, next: planned(row, asked, NO_TIME) });
					return null;
				}, ctx),
			later: ({ id, asked, next, trouble }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(pulls, { id });
					if (row !== undefined) tx.update(pulls, { id }, { trouble, next: planned(row, asked, next) });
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
			set: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(settings, row);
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
