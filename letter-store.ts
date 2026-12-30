// The store of what coordinators write to other projects' (`LetterStore`, `letters.ts`): what waits for people to let it
// go, what went where, as each may be answered once, and to whom people always let one write. Tables of its own, beside
// the others.

import {
	and,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	lt,
	method,
	ne,
	nul,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, LETTERS_MAX, Letter, LetterFacts, LINKS_MAX, LinkFacts } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = obj({ id: str() });
const Pair = { coordinator: CoordinatorId, to: CoordinatorId };

/** A letter as the server knows it: whose, `to` whom it went (`""`: it waits), and whether it was answered. */
const Kept = obj({ ...LetterFacts, coordinator: CoordinatorId, to: str(), answered: bool() });

/** To whom a coordinator may write by itself, and `by` whose word. */
const KeptLink = obj({ ...LinkFacts, to: CoordinatorId, by: PersonId });

/** To whom a coordinator may write by itself (see `KeptLink`). */
export type KeptLink = Static<typeof KeptLink>;

/** How long one that was sent may be answered. */
const ANSWERS_MS = 30 * 24 * 3_600_000;

export const LetterStore = coordinatorPlugin.local("letters", {
	version: 1,
	params: {},
	members: {
		/** What a Coordinator's waits to send, in the order it was written. */
		letters: queries(Letter, { waiting: Of }),
		/** One, whoever's. */
		one: method(One, union([Kept, nul()])),
		/** Keeps one, `to` whom it goes at once or `""` to wait; its id, `null` where too many wait. */
		put: method(obj({ coordinator: CoordinatorId, project: str(), text: str(), to: str() }), union([str(), nul()])),
		sent: method(obj({ id: str(), to: CoordinatorId }), nul()),
		answered: method(One, nul()),
		/** Drops one; `false` where it is gone. */
		drop: method(obj({ coordinator: CoordinatorId, id: str() }), bool()),
		/** To whom a Coordinator's may write by itself. */
		links: queries(KeptLink, { of: Of }),
		/** Lets it, or changes what is known of that; `false` where there are too many. */
		link: method(obj({ ...Pair, name: str(), by: PersonId }), bool()),
		/** No more; `false` where it may not. */
		unlink: method(obj(Pair), bool()),
		/** Drops all of a Coordinator that is gone, also what others keep of it. */
		clear: method(Of, nul()),
	},
});

const Letters = coordinatorPlugin.table("project-letter", {
	version: 1,
	columns: {
		/** In the order they were written. */
		id: str(),
		coordinator: CoordinatorId,
		project: str(),
		text: str(),
		to: str(),
		answered: bool(),
		at: EpochMs,
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "to", "id"], by_target: ["to"] },
});

const Links = coordinatorPlugin.table("project-link", {
	version: 1,
	columns: { coordinator: CoordinatorId, to: CoordinatorId, name: str(), by: PersonId },
	key: ["coordinator", "to"],
	indexes: { by_target: ["to"] },
});

/** Serves `LetterStore` on `host`. */
export function serveLetterStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LetterStore, (_params, self) => {
		const letters = self.table(Letters);
		const links = self.table(Links);
		/** Index `by_coordinator`. */
		const waiting = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Letters)
				.where((row) => and(eq(row.coordinator, coordinator), eq(row.to, "")))
				.orderBy((row) => row.id);
		/** The key. */
		const of = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Links)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.to);
		return {
			letters: self.queries(letters, { map: ({ id, project, text }) => ({ id, project, text }) }, { waiting }),
			one: async (key, ctx) => {
				const row = await letters.get(key, ctx);
				if (row === undefined) return null;
				const { at: _, ...one } = row;
				return one;
			},
			put: (letter, ctx) =>
				self.tx(async (tx) => {
					const { coordinator } = letter;
					// Cast: a moment, reckoned.
					const before = (epochNow() - ANSWERS_MS) as EpochMs;
					tx.deleteWhere(letters, (row) =>
						and(eq(row.coordinator, coordinator), ne(row.to, ""), lt(row.at, before)),
					);
					if (letter.to === "") {
						const { items } = await tx.page(letters, waiting({ coordinator }), LETTERS_MAX);
						if (items.length >= LETTERS_MAX) return null;
					}
					const id = uuidv7();
					tx.put(letters, { id, ...letter, answered: false, at: epochNow() });
					return id;
				}, ctx),
			sent: ({ id, to }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(letters, { id })) !== undefined) tx.update(letters, { id }, { to, at: epochNow() });
					return null;
				}, ctx),
			answered: (key, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(letters, key)) !== undefined) tx.update(letters, key, { answered: true });
					return null;
				}, ctx),
			drop: ({ coordinator, id }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(letters, { id }))?.coordinator !== coordinator) return false;
					tx.delete(letters, { id });
					return true;
				}, ctx),
			links: self.queries(links, { map: ({ coordinator: _, ...link }) => link }, { of }),
			link: (link, ctx) =>
				self.tx(async (tx) => {
					const { coordinator, to } = link;
					if ((await tx.get(links, { coordinator, to })) === undefined) {
						const { items } = await tx.page(links, of({ coordinator }), LINKS_MAX);
						if (items.length >= LINKS_MAX) return false;
					}
					tx.put(links, link);
					return true;
				}, ctx),
			unlink: (key, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(links, key)) === undefined) return false;
					tx.delete(links, key);
					return true;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(letters, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(letters, (row) => eq(row.to, coordinator));
					tx.deleteWhere(links, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(links, (row) => eq(row.to, coordinator));
					return null;
				}, ctx),
		};
	});
}
