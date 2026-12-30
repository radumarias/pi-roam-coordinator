// The store of what coordinators write to other projects' (`LetterStore`, `letters.ts`): what waits for people to let it
// go, what went where, as each may be answered once, and to whom people always let one write. Tables of its own, beside
// the others.

import {
	and,
	arr,
	bool,
	type Ctx,
	EpochMs,
	epochNow,
	epochPlus,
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
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, LETTERS_MAX, Letter, LetterFacts, LINKS_MAX, LinkFacts } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { lineOf } from "./words.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = obj({ id: str() });
const Pair = { coordinator: CoordinatorId, to: CoordinatorId };

/** What is kept of a letter: whose, and `to` whom it goes or went (`""`: it waits); its text only until it arrived. */
const KeptFacts = { ...LetterFacts, coordinator: CoordinatorId, to: str() };

/**
 * A letter as the server knows it: with its first `line`, to whom it was sent last (`tried`), as it may be there though
 * it waits, and what was sent back (`reply`), as that may be, too.
 */
const Kept = obj({ ...KeptFacts, line: str(), tried: str(), reply: str() });

/** A letter as the server knows it (see `Kept`). */
export type Kept = Static<typeof Kept>;

/** To whom a coordinator may write by itself, and `by` whose word. */
const KeptLink = obj({ ...LinkFacts, to: CoordinatorId, by: PersonId });

/** To whom a coordinator may write by itself (see `KeptLink`). */
export type KeptLink = Static<typeof KeptLink>;

/** How long one that was sent may be answered; answered, it is dropped. */
const ANSWERS_MS = 30 * 24 * 3_600_000;

export const LetterStore = coordinatorPlugin.local("letters", {
	version: 1,
	params: {},
	members: {
		/** What a Coordinator's waits to send, in the order it was written. */
		letters: queries(Letter, { waiting: Of }),
		/** One, whoever's. */
		one: method(One, union([Kept, nul()])),
		/** Those that go somewhere and didn't arrive yet, whoever's. */
		onTheirWay: method(obj({}), arr(Kept)),
		/** Keeps one, `to` whom it goes or `""` to wait; `false` where too many wait. */
		put: method(obj(KeptFacts), bool()),
		/** One is sent `to` another's. */
		goes: method(obj({ id: str(), to: str() }), nul()),
		/** One is answered with `text`; `false` where it was with another. */
		replies: method(obj({ id: str(), text: str() }), bool()),
		/** One waits again. */
		waits: method(One, nul()),
		/** One is there: its text is no longer kept. */
		arrived: method(One, nul()),
		/** One waits no more; kept where it may have arrived, as it may be answered. */
		turnedDown: method(One, nul()),
		/** Drops one; `false` where it is gone. */
		drop: method(obj({ coordinator: CoordinatorId, id: str() }), bool()),
		/** To whom a Coordinator's may write by itself. */
		links: queries(KeptLink, { of: Of }),
		/** Lets it, by the name people allowed; `false` where there are too many. */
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
		line: str(),
		to: str(),
		tried: str(),
		reply: str(),
		at: EpochMs,
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "to", "id"], by_age: ["coordinator", "at"], by_target: ["to"] },
});

const Links = coordinatorPlugin.table("project-link", {
	version: 1,
	columns: { coordinator: CoordinatorId, to: CoordinatorId, name: str(), by: PersonId },
	key: ["coordinator", "to"],
	indexes: { by_target: ["to"] },
});

const keptOf = ({ at: _, ...one }: Kept & { readonly at: EpochMs }): Kept => one;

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
		/** What went out, the oldest first: index `by_age`. */
		const sent = (coordinator: CoordinatorId) =>
			query(Letters)
				.where((row) => and(eq(row.coordinator, coordinator), ne(row.to, "")))
				.orderBy((row) => row.at);
		/** The key. */
		const of = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Links)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.to);
		/** What went out and is known as not there yet. */
		const onTheirWay = query(Letters).where((row) => and(ne(row.to, ""), ne(row.text, "")));
		const change = (
			id: string,
			to: { readonly to?: string; readonly tried?: string; readonly text?: string; readonly at?: EpochMs },
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			self.tx(async (tx) => {
				if ((await tx.get(letters, { id })) !== undefined) tx.update(letters, { id }, to);
				return null;
			}, ctx);
		return {
			letters: self.queries(
				letters,
				{ map: ({ id, project, text, tried }) => ({ id, project, text, isMaybeThere: tried !== "" }) },
				{ waiting },
			),
			one: async (key, ctx) => {
				const row = await letters.get(key, ctx);
				return row === undefined ? null : keptOf(row);
			},
			onTheirWay: async (_args, ctx) => {
				const { items } = await letters.page(onTheirWay, 1_000, ctx);
				return items.map(keptOf);
			},
			put: (letter, ctx) =>
				self.tx(async (tx) => {
					const { coordinator, to } = letter;
					const at = epochNow();
					// Looked at first: deleting has everyone who reads letters read them again.
					const [oldest] = (await tx.page(letters, sent(coordinator), 1)).items;
					const old = epochPlus(at, -ANSWERS_MS);
					if (oldest !== undefined && oldest.at < old)
						tx.deleteWhere(letters, (row) =>
							and(eq(row.coordinator, coordinator), ne(row.to, ""), lt(row.at, old)),
						);
					if (to === "") {
						const { items } = await tx.page(letters, waiting({ coordinator }), LETTERS_MAX);
						if (items.length >= LETTERS_MAX) return false;
					}
					tx.put(letters, { ...letter, line: lineOf(letter.text), tried: "", reply: "", at });
					return true;
				}, ctx),
			goes: ({ id, to }, ctx) => change(id, { to, tried: to, at: epochNow() }, ctx),
			replies: ({ id, text }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(letters, { id });
					if (row === undefined || (row.reply !== "" && row.reply !== text)) return false;
					tx.update(letters, { id }, { reply: text });
					return true;
				}, ctx),
			waits: ({ id }, ctx) => change(id, { to: "" }, ctx),
			arrived: ({ id }, ctx) => change(id, { text: "" }, ctx),
			turnedDown: ({ id }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(letters, { id });
					if (row?.tried === "") tx.delete(letters, { id });
					else if (row !== undefined) tx.update(letters, { id }, { to: row.tried, text: "" });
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
					tx.updateWhere(letters, (row) => eq(row.tried, coordinator), { tried: "" });
					tx.deleteWhere(links, (row) => eq(row.coordinator, coordinator));
					tx.deleteWhere(links, (row) => eq(row.to, coordinator));
					return null;
				}, ctx),
		};
	});
}
