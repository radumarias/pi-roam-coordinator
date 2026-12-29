// The store of what threads were told of their pull requests (`FollowStore`): one row per thread's own folder
// (`work-store.ts`), and whether a Coordinator's threads see to them by themselves. Tables of their own, beside the others.

import {
	arr,
	bool,
	eq,
	type FacetHost,
	inArray,
	int,
	method,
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
import { CoordinatorId, type ThreadPull } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

/**
 * What a thread was told of the pull request at `url` (see `Followed` in `follow.ts`), by its folder's id. `looked`: how GitHub said it
 * stood when all of it was seen to, so the same is looked at once; `isStuck`: a person has to see to it; `others`: how
 * many comments there weren't passed on.
 */
const Follow = {
	id: str(),
	coordinator: CoordinatorId,
	session: SessionId,
	url: str(),
	failed: str(),
	conflict: str(),
	tries: int(),
	seen: str(),
	looked: str(),
	isStuck: bool(),
	others: int(),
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
	return { stuck: told.isStuck && state !== "merged" && state !== "closed", others: told.others };
}

/** Whether threads see to their pull requests by themselves. */
const StoredFollowSettings = obj({ coordinator: CoordinatorId, follows: bool() });

/** What is set where nothing is. */
export const NO_FOLLOWS_SET = { follows: true };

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
		one: method(obj({ id: str() }), union([StoredFollow, nul()])),
		keep: method(StoredFollow, nul()),
		forget: method(obj({ session: str() }), nul()),
		set: method(obj({ coordinator: CoordinatorId, follows: bool() }), nul()),
		clear: method(Of, nul()),
	},
});

const Follows = coordinatorPlugin.table("follows", {
	version: 1,
	columns: Follow,
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "id"], by_session: ["session"] },
});

const Settings = coordinatorPlugin.table("follow-settings", {
	version: 1,
	columns: { coordinator: CoordinatorId, follows: bool() },
	key: ["coordinator"],
	indexes: {},
});

/** Serves `FollowStore` on `host`. */
export function serveFollowStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FollowStore, (_params, self) => {
		const follows = self.table(Follows);
		const settings = self.table(Settings);
		// Index `by_coordinator`.
		const ofCoordinator = ({ coordinator }: { readonly coordinator: CoordinatorId }) =>
			query(Follows)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.id);
		return {
			follows: self.queries(
				follows,
				{ map: (row) => row },
				{
					of: (args: { coordinator: CoordinatorId }) => ofCoordinator(args),
					// Index `by_session`.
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
			one: async (key, ctx) => (await follows.get(key, ctx)) ?? null,
			keep: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(follows, row);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(follows, (row) => eq(row.session, session as SessionId));
					return null;
				}, ctx),
			set: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(settings, row);
					// Whoever switches it off sees to it, and on again it starts anew.
					if (!row.follows)
						for await (const { id } of tx.rows(follows, ofCoordinator(row)))
							tx.update(follows, { id }, { isStuck: false, tries: 0 });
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
