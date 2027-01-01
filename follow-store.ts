// The store of what threads were told of their pull requests (`FollowStore`): one row per
// thread, and whether a Coordinator's threads see to them by themselves. Tables of their own, beside the others.

import {
	arr,
	bool,
	type Ctx,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	inArray,
	int,
	json,
	method,
	NO_TIME,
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
import { CoordinatorId, isOver, type ThreadPull } from "./contract.ts";
import { Followed } from "./follow.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { isNews } from "./queue-store.ts";

/** What a thread will have been told once it heard what waits for it under `id` in the queue since `at`; `words`: what tells that text from others. */
const Waits = union([obj({ id: str(), told: Followed, words: str(), at: EpochMs }), nul()]);

/**
 * What a thread was `told` of the pull request at `url`, and what `waits` for it. `looked`: how GitHub said it stood
 * when all of it was seen to, so the same is looked at once; `isStuck`: a person has to see to it; `others`: how many
 * comments there weren't passed on; `givenAt`: when it heard the last news, `doneAt`: when it was
 * done with that.
 */
const Follow = {
	session: SessionId,
	coordinator: CoordinatorId,
	url: str(),
	told: Followed,
	waits: Waits,
	looked: str(),
	isStuck: bool(),
	others: int(),
	givenAt: EpochMs,
	doneAt: EpochMs,
};
const StoredFollow = obj(Follow);

/** What a thread was told of its pull request, as stored (see `Follow`). */
export type StoredFollow = Static<typeof StoredFollow>;

/** What people are shown of a thread's pull request beside how it stands, by what the thread was `told` of it. */
export function standsAt(
	{ url, state }: Pick<ThreadPull, "url" | "state">,
	told: StoredFollow | undefined,
): Pick<ThreadPull, "stuck" | "others"> {
	if (told?.url !== url) return { stuck: false, others: 0 };
	return { stuck: told.isStuck && !isOver(state), others: told.others };
}

/** Whether threads see to their pull requests by themselves, and since when. */
const StoredFollowSettings = obj({ coordinator: CoordinatorId, follows: bool(), since: EpochMs });

/** What is set where nothing is. */
export const NO_FOLLOWS_SET = { follows: true, since: NO_TIME };

const Of = obj({ coordinator: CoordinatorId });

export const FollowStore = coordinatorPlugin.local("follows", {
	version: 1,
	params: {},
	members: {
		follows: queries(StoredFollow, {
			/** Those of a Coordinator's threads. */
			of: Of,
			/** Those of some threads. */
			ofSessions: obj({ sessions: arr(str()) }),
		}),
		settings: queries(StoredFollowSettings, { one: Of }),
		one: method(obj({ session: str() }), union([StoredFollow, nul()])),
		keep: method(StoredFollow, nul()),
		forget: method(obj({ session: str() }), nul()),
		/** Thread `session` heard what waited for it under `id`, or isn't to, at `at`. */
		given: method(obj({ session: str(), id: str(), at: EpochMs }), nul()),
		/** Thread `session` isn't woken by what waited for it under `id`; what was written it hears another time. */
		left: method(obj({ session: str(), id: str() }), nul()),
		/** How it is set, `at` being since when where nothing was: what is there already people saw to. */
		begin: method(obj({ coordinator: CoordinatorId, at: EpochMs }), StoredFollowSettings),
		/** Set at `at`. */
		set: method(obj({ coordinator: CoordinatorId, follows: bool(), at: EpochMs }), nul()),
		clear: method(Of, nul()),
	},
});

const Follows = coordinatorPlugin.table("follows", {
	version: 1,
	columns: { ...Follow, told: json(Followed, { version: 1 }), waits: json(Waits, { version: 1 }) },
	key: ["session"],
	indexes: { by_coordinator: ["coordinator", "session"] },
});

const Settings = coordinatorPlugin.table("follow-settings", {
	version: 1,
	columns: { coordinator: CoordinatorId, follows: bool(), since: EpochMs },
	key: ["coordinator"],
	indexes: {},
});

type Item = { readonly id: string; readonly thread: string };

/** Notes that a thread isn't woken by what waited for it: what people wrote it hears once it is used again. */
export async function left({ id, thread }: Item, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	if (isNews(id)) await (await ctx.get(FollowStore, {})).left({ session: thread, id }, ctx);
}

/** Notes that a thread heard, or isn't to hear, what waited for it: only news of its pull request is kept in mind. */
export async function heard({ id, thread }: Item, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	if (isNews(id)) await (await ctx.get(FollowStore, {})).given({ session: thread, id, at: epochNow() }, ctx);
}

/** Serves `FollowStore` on `host`. */
export function serveFollowStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FollowStore, (_params, self) => {
		const follows = self.table(Follows);
		const settings = self.table(Settings);
		// Index `by_coordinator`; in the order of their pull requests (`pull-store.ts`), so as many of these are the same.
		const ofCoordinator = ({ coordinator }: { readonly coordinator: CoordinatorId }) =>
			query(Follows)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.session, "desc");
		return {
			follows: self.queries(
				follows,
				{ map: (row) => row },
				{
					of: (args: { coordinator: CoordinatorId }) => ofCoordinator(args),
					// The key.
					ofSessions: ({ sessions }: { sessions: string[] }) =>
						// Cast: ids compared as the text they are.
						query(Follows).where((row) => inArray(row.session, sessions as SessionId[])),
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
			// Cast here and below: an id compared as the text it is.
			one: async ({ session }, ctx) => (await follows.get({ session: session as SessionId }, ctx)) ?? null,
			keep: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(follows, row);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(follows, { session: session as SessionId });
					return null;
				}, ctx),
			given: ({ session, id, at }, ctx) =>
				self.tx(async (tx) => {
					const key = { session: session as SessionId };
					const waits = (await tx.get(follows, key))?.waits;
					if (waits?.id === id)
						tx.update(follows, key, { told: waits.told, waits: null, givenAt: at, doneAt: NO_TIME });
					return null;
				}, ctx),
			left: ({ session, id }, ctx) =>
				self.tx(async (tx) => {
					const key = { session: session as SessionId };
					const { waits, told } = (await tx.get(follows, key)) ?? {};
					if (waits?.id !== id) return null;
					const { heard, aside } = told!;
					tx.update(follows, key, { told: { ...waits.told, heard, aside }, waits: null, looked: "" });
					return null;
				}, ctx),
			begin: ({ coordinator, at }, ctx) =>
				self.tx(async (tx) => {
					const kept = await tx.get(settings, { coordinator });
					if (kept !== undefined) return kept;
					const fresh = { coordinator, follows: true, since: at };
					tx.put(settings, fresh);
					return fresh;
				}, ctx),
			set: ({ coordinator, follows: on, at }, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(settings, { coordinator });
					const since = on && before?.follows !== true ? at : (before?.since ?? at);
					tx.put(settings, { coordinator, follows: on, since });
					// Whoever switches it off sees to it, and on again it starts anew.
					if (!on)
						for await (const { session, told } of tx.rows(follows, ofCoordinator({ coordinator })))
							tx.update(
								follows,
								{ session },
								{ isStuck: false, looked: "", waits: null, told: { ...told, tries: 0 } },
							);
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(follows, (row) => eq(row.coordinator, coordinator));
					tx.delete(settings, { coordinator });
					return null;
				}, ctx),
		};
	});
}
