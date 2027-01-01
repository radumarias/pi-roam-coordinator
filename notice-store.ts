// The store of what people are told of (`NoticeStore`): each thing once, by its id, for the page to show and, where a
// Coordinator's people gave an address, waiting to be sent there; and what they chose. Tables of their own.

import {
	and,
	arr,
	bool,
	type ColumnsOf,
	type Ctx,
	EpochMs,
	epochPlus,
	eq,
	type FacetHost,
	gt,
	type Implementation,
	int,
	json,
	lt,
	lte,
	method,
	NO_TIME,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type RowOf,
	SessionId,
	type Static,
	str,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { AlertEvent, AlertForm, CoordinatorId, FIRST_ALERTS, Notice, NoticeFacts } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = { coordinator: CoordinatorId };

/**
 * What a Coordinator's people chose; `address` where alerts go (`""`: nowhere), `isAnywhere` whether that may lead into
 * the server's own network, `base` the address they open Pi at, `trouble` what kept the last alert from arriving (`""`: nothing).
 */
export const AlertSetting = obj({
	...Of,
	events: arr(AlertEvent),
	address: str(),
	isAnywhere: bool(),
	form: AlertForm,
	base: str(),
	trouble: str(),
});

/** What a Coordinator's people chose (see `AlertSetting`). */
export type AlertSetting = Static<typeof AlertSetting>;

/** The settings where people chose nothing yet. */
export const NO_ALERTS_SET: Omit<AlertSetting, "coordinator"> = {
	events: [...FIRST_ALERTS],
	address: "",
	isAnywhere: false,
	form: "ntfy",
	base: "",
	trouble: "",
};

/** A notice as kept: with the questions it is about, by which it is known whether they still wait. */
const StoredFacts = { ...NoticeFacts, requests: arr(str()) };

/** A notice that waits to be sent, tried `tries` times. */
const Waiting = obj({ ...StoredFacts, tries: int() });

/** A notice that waits to be sent (see `Waiting`). */
export type Waiting = Static<typeof Waiting>;

/** The most notices sent in one alert. */
const AT_ONCE = 100;

/** How long a notice is kept, so the same is no news again. */
const KEPT_MS = 7 * 24 * 3_600_000;

/** How long after it was opened or changed a pull request isn't called ready yet: its checks may be about to begin. */
const SETTLED_MS = 2 * 60_000;

export const NoticeStore = coordinatorPlugin.local("notices", {
	version: 1,
	params: {},
	members: {
		/** Keeps a notice, to be sent where there is an address; `false` where it is known, or people chose not to hear of it. */
		add: method(obj({ ...Of, ...StoredFacts }), bool()),
		/** A Coordinator's, the newest first. */
		notices: queries(Notice, { of: obj(Of) }),
		/** The Coordinators something of waits to be sent at `at`, and when the next after these is (`NO_TIME`: there is none). */
		due: method(obj({ at: EpochMs }), obj({ due: arr(CoordinatorId), next: EpochMs })),
		/** That something waits, or waits longer: each change of it. */
		waits: queries(obj({ id: str(), due: EpochMs }), { all: obj({}) }),
		/** What of a Coordinator's waits to be sent at `at`, the oldest first. */
		waiting: method(obj({ ...Of, at: EpochMs }), arr(Waiting)),
		/** Has no failure of `session` be sent that still waits to be: it went on. Not that it left a pull request as it is. */
		mended: method(obj({ ...Of, session: SessionId }), nul()),
		/** Has nothing more be sent of `ids`. */
		dropped: method(obj({ ...Of, ids: arr(str()) }), nul()),
		/** The same once address `tried` had them; `trouble`: what it refused them for. Nothing where that is no longer it. */
		sent: method(obj({ ...Of, ids: arr(str()), tried: str(), trouble: str() }), nul()),
		/** Has `ids` be tried again at `at`, for `trouble` with address `tried`; nothing where that is no longer it. */
		later: method(obj({ ...Of, ids: arr(str()), tried: str(), at: EpochMs, trouble: str() }), nul()),
		/**
		 * Whether people are to be told that `commit` of pull request `url` is ready, as it was found at `at`: not again
		 * after `toldReady`, nor just after it was first seen or, where that is longer ago, the pull request changed.
		 */
		ready: method(
			obj({ ...Of, session: SessionId, url: str(), commit: str(), at: EpochMs, changedAt: EpochMs }),
			bool(),
		),
		/** Notes that they were. */
		toldReady: method(obj({ ...Of, url: str(), commit: str() }), nul()),
		/** What a Coordinator's people chose. */
		setting: method(obj(Of), AlertSetting),
		settings: queries(AlertSetting, { one: obj(Of) }),
		/** Changes that. Where it goes set, nothing is in the way of that yet; without one nothing waits. */
		set: method(
			obj({
				...Of,
				events: opt(arr(AlertEvent)),
				address: opt(str()),
				isAnywhere: opt(bool()),
				form: opt(AlertForm),
				base: opt(str()),
			}),
			nul(),
		),
		/** Forgets a deleted session's. */
		forget: method(obj({ session: SessionId }), nul()),
		clear: method(obj(Of), nul()),
	},
});

/** The notices; `due`: when one is to be sent (`NO_TIME`: never, or it was). */
const Notices = coordinatorPlugin.table("notice", {
	version: 1,
	columns: {
		...Of,
		...NoticeFacts,
		event: str(),
		requests: json(arr(str()), { version: 1 }),
		due: EpochMs,
		tries: int(),
	},
	key: ["coordinator", "id"],
	indexes: { by_coordinator: ["coordinator", "at"], by_due: ["due"], by_session: ["session"] },
});

/** The pull requests that were found ready, each by the commit it was so at last: `since` when, `isTold` whether people were. */
const Ready = coordinatorPlugin.table("alert-ready", {
	version: 1,
	columns: { ...Of, url: str(), session: SessionId, commit: str(), since: EpochMs, isTold: bool() },
	key: ["coordinator", "url"],
	indexes: { by_session: ["session"] },
});

/** What they chose, a row once they did. */
const Settings = coordinatorPlugin.table("alert-setting", {
	version: 1,
	columns: {
		...Of,
		events: json(arr(AlertEvent), { version: 1 }),
		address: str(),
		isAnywhere: bool(),
		form: str(),
		base: str(),
		trouble: str(),
	},
	key: ["coordinator"],
});

/** Serves `NoticeStore` on `host`. */
export function serveNoticeStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(NoticeStore, (_params, self) => {
		const notices = self.table(Notices);
		const settings = self.table(Settings);
		const ready = self.table(Ready);
		const unset = (coordinator: CoordinatorId): AlertSetting => ({ coordinator, ...NO_ALERTS_SET });
		type Row = RowOf<ColumnsOf<typeof Notices>>;
		const FACTS = ["id", "event", "session", "name", "text", "url", "at"] as const;
		const factsOf = ({ id, event, session, name, text, url, at }: Pick<Row, (typeof FACTS)[number]>): Notice => {
			// Cast: written from a `Notice`.
			return { id, event: event as AlertEvent, session, name, text, url, at };
		};
		// Cast: written from an `AlertSetting`.
		const settingOf = (row: RowOf<ColumnsOf<typeof Settings>>) => ({ ...row, form: row.form as AlertForm });
		// Index `by_coordinator`.
		const of = ({ coordinator }: { coordinator: CoordinatorId }, order: "asc" | "desc" = "desc") =>
			query(Notices)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.at, order);
		// Index `by_due`.
		const waiting = () =>
			query(Notices)
				.where((row) => gt(row.due, NO_TIME))
				.orderBy((row) => row.due);
		/** Changes a notice that is still there. */
		const changed = async (
			tx: Tx,
			key: { readonly coordinator: CoordinatorId; readonly id: string },
			change: (row: Row) => Partial<Pick<Row, "due" | "tries">> | undefined,
		) => {
			const row = await tx.get(notices, key);
			const changes = row && change(row);
			if (changes !== undefined) tx.update(notices, key, changes);
		};
		/** Notes `trouble` with address `tried`; `false`, and nothing noted, where that is no longer it. */
		const noted = async (tx: Tx, coordinator: CoordinatorId, tried: string, trouble: string) => {
			const row = await tx.get(settings, { coordinator });
			if (row?.address !== tried) return false;
			if (row.trouble !== trouble) tx.update(settings, { coordinator }, { trouble });
			return true;
		};
		const done = async (tx: Tx, coordinator: CoordinatorId, ids: readonly string[]) => {
			for (const id of ids) await changed(tx, { coordinator, id }, () => ({ due: NO_TIME }));
			return null;
		};
		const members: Implementation<typeof NoticeStore, Ctx<PiRoamPrincipal>> = {
			notices: self.queries(
				notices,
				{ map: factsOf, reads: FACTS },
				{ of: (args: { coordinator: CoordinatorId }) => of(args) },
			),
			waits: self.queries(
				notices,
				{ map: ({ id, due }) => ({ id, due }), reads: ["id", "due"] },
				{ all: (_args: object) => waiting() },
			),
			add: ({ coordinator, ...notice }, ctx) =>
				self.tx(async (tx) => {
					const { id, event, at: now } = notice;
					if ((await tx.get(notices, { coordinator, id })) !== undefined) return false;
					const { events, address } = (await tx.get(settings, { coordinator })) ?? unset(coordinator);
					if (!events.includes(event)) return false;
					// Later than any before, so a page knows what it had by that, also where clocks jump or two come at once.
					const last = (await tx.page(notices, of({ coordinator }), 1)).items[0]?.at ?? NO_TIME;
					const at = now > last ? now : epochPlus(last, 1);
					tx.put(notices, { coordinator, ...notice, at, due: address === "" ? NO_TIME : now, tries: 0 });
					const old = epochPlus(at, -KEPT_MS);
					// Looked at first: deleting has everyone who reads notices read them again.
					const { items } = await tx.page(notices, of({ coordinator }, "asc"), 1);
					if (items.some((one) => one.at < old))
						tx.deleteWhere(notices, (row) => and(eq(row.coordinator, coordinator), lt(row.at, old)));
					return true;
				}, ctx),
			due: async ({ at }, ctx) => {
				const due = new Set<CoordinatorId>();
				let next = NO_TIME;
				for await (const row of notices.rows(waiting(), ctx)) {
					if (row.due > at) {
						next = row.due;
						break;
					}
					due.add(row.coordinator);
				}
				return { due: [...due], next };
			},
			waiting: async ({ coordinator, at }, ctx) => {
				// Index `by_coordinator`: a week's at most.
				const due = query(Notices)
					.where((row) => and(eq(row.coordinator, coordinator), gt(row.due, NO_TIME), lte(row.due, at)))
					.orderBy((row) => row.at);
				const { items } = await notices.page(due, AT_ONCE, ctx);
				return items.map((row) => ({ ...factsOf(row), requests: [...row.requests], tries: row.tries }));
			},
			mended: ({ coordinator, session }, ctx) =>
				self.tx(async (tx) => {
					const fails: AlertEvent = "fails";
					tx.updateWhere(
						notices,
						(row) =>
							and(
								eq(row.session, session),
								eq(row.coordinator, coordinator),
								eq(row.event, fails),
								eq(row.url, ""),
								gt(row.due, NO_TIME),
							),
						{ due: NO_TIME },
					);
					return null;
				}, ctx),
			dropped: ({ coordinator, ids }, ctx) => self.tx((tx) => done(tx, coordinator, ids), ctx),
			sent: ({ coordinator, ids, tried, trouble }, ctx) =>
				self.tx(
					async (tx) => ((await noted(tx, coordinator, tried, trouble)) ? done(tx, coordinator, ids) : null),
					ctx,
				),
			later: ({ coordinator, ids, tried, at, trouble }, ctx) =>
				self.tx(async (tx) => {
					if (!(await noted(tx, coordinator, tried, trouble))) return null;
					// Meanwhile people may have taken the address away.
					for (const id of ids)
						await changed(tx, { coordinator, id }, ({ due, tries }) =>
							due === NO_TIME ? undefined : { due: at, tries: tries + 1 },
						);
					return null;
				}, ctx),
			ready: ({ at, changedAt, ...found }, ctx) =>
				self.tx(async (tx) => {
					const { coordinator, url, commit } = found;
					const row = await tx.get(ready, { coordinator, url });
					if (row?.commit === commit) return !row.isTold && at >= epochPlus(row.since, SETTLED_MS);
					const since = changedAt < at ? changedAt : at;
					tx.put(ready, { ...found, since, isTold: false });
					return at >= epochPlus(since, SETTLED_MS);
				}, ctx),
			toldReady: ({ commit, ...key }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(ready, key))?.commit === commit) tx.update(ready, key, { isTold: true });
					return null;
				}, ctx),
			setting: async ({ coordinator }, ctx) => {
				const row = await settings.get({ coordinator }, ctx);
				return row === undefined ? unset(coordinator) : settingOf(row);
			},
			settings: self.queries(
				settings,
				{ map: settingOf },
				{
					// The key.
					one: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Settings).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			set: ({ coordinator, ...changes }, ctx) =>
				self.tx(async (tx) => {
					const before = (await tx.get(settings, { coordinator })) ?? unset(coordinator);
					const isNew = changes.address !== undefined || changes.form !== undefined;
					const isAnywhere = changes.address === undefined && before.isAnywhere;
					tx.put(settings, { ...before, isAnywhere, ...(isNew ? { trouble: "" } : {}), ...changes });
					if (changes.address === "")
						tx.updateWhere(notices, (row) => eq(row.coordinator, coordinator), { due: NO_TIME });
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(notices, (row) => eq(row.session, session));
					tx.deleteWhere(ready, (row) => eq(row.session, session));
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(notices, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(ready, (row) => eq(row.coordinator, coordinator));
					tx.delete(settings, { coordinator });
					return null;
				}, ctx),
		};
		return members;
	});
}
