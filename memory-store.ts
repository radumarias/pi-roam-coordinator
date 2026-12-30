// The store of what a coordinated workspace remembers (`MemoryStore`): notes by name, however that is written. A table of
// its own, beside the others.

import {
	and,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, MEMORY_MAX, MemoryBy, MemoryHead, MemoryInput, MemoryNote } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = obj({ coordinator: CoordinatorId, name: str() });

/**
 * What came of keeping a note: it is `kept`; it says nothing somewhere (`blank`); `there` is one of its name already;
 * that one `changed` since it was read, or is `gone`; or there are as many as there may be (`full`).
 */
const Kept = oneOf("kept", "blank", "there", "changed", "gone", "full");

/** What came of keeping a note (see `Kept`). */
export type Kept = Static<typeof Kept>;

/** What came of dropping a note: it is `gone` already, or it `changed` since it was read. */
const Dropped = oneOf("dropped", "gone", "changed");

export const MemoryStore = coordinatorPlugin.local("memory", {
	version: 1,
	params: {},
	members: {
		/** A Coordinator's notes by name, without their texts. */
		heads: queries(MemoryHead, { of: Of }),
		/** One whole. */
		notes: queries(MemoryNote, { one: One }),
		/** Keeps a new note, or in place of the one of its name that is `version`, as it was read; that keeps its name. */
		keep: method(obj({ coordinator: CoordinatorId, ...MemoryInput, by: MemoryBy, version: opt(str()) }), Kept),
		/** Drops one that is `version` still. */
		drop: method(obj({ coordinator: CoordinatorId, name: str(), version: str() }), Dropped),
		clear: method(Of, nul()),
	},
});

const Notes = coordinatorPlugin.table("memory", {
	version: 1,
	columns: {
		coordinator: CoordinatorId,
		/** The name as it is found by (`keyOf`). */
		key: str(),
		name: str(),
		summary: str(),
		text: str(),
		by: str(),
		at: EpochMs,
		/** Another at each change. */
		version: str(),
	},
	key: ["coordinator", "key"],
	indexes: {},
});

/** What a name is found by: how it is spaced or which letters are capitals makes no other note of it. */
const keyOf = (name: string) => nameOf(name).normalize("NFKC").toLowerCase();

/** A name, or a summary, in one line. */
export const nameOf = (name: string) => name.trim().replace(/\s+/g, " ");

/** Who kept a note. Cast: written by `keep` alone, whose schema checked it. */
const byOf = (by: string) => by as MemoryHead["by"];

/** Serves `MemoryStore` on `host`. */
export function serveMemoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(MemoryStore, (_params, self) => {
		const notes = self.table(Notes);
		return {
			heads: self.queries(
				notes,
				{
					map: ({ name, summary, by, at }) => ({ name, summary, by: byOf(by), at }),
					reads: ["name", "summary", "by", "at"],
				},
				{
					// The key.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Notes)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.key),
				},
			),
			notes: self.queries(
				notes,
				{
					map: ({ name, summary, text, by, at, version }) => {
						return { name, summary, text, by: byOf(by), at, version };
					},
				},
				{
					// The key.
					one: ({ coordinator, name }: { coordinator: CoordinatorId; name: string }) =>
						query(Notes).where((row) => and(eq(row.coordinator, coordinator), eq(row.key, keyOf(name)))),
				},
			),
			keep: ({ coordinator, name, summary, text, by, version }, ctx) =>
				self.tx(async (tx) => {
					const said = { name: nameOf(name), summary: nameOf(summary), text: text.trim() };
					if (Object.values(said).includes("")) return "blank";
					const key = keyOf(name);
					const before = await tx.get(notes, { coordinator, key });
					if (version === undefined && before !== undefined) return "there";
					if (version !== undefined && before === undefined) return "gone";
					if (version !== undefined && before?.version !== version) return "changed";
					if (before === undefined) {
						const of = query(Notes).where((row) => eq(row.coordinator, coordinator));
						if ((await tx.page(notes, of, MEMORY_MAX)).items.length === MEMORY_MAX) return "full";
					}
					const kept = { ...said, name: before?.name ?? said.name, by, at: epochNow(), version: uuidv7() };
					tx.put(notes, { coordinator, key, ...kept });
					return "kept";
				}, ctx),
			drop: ({ coordinator, name, version }, ctx) =>
				self.tx(async (tx) => {
					const key = { coordinator, key: keyOf(name) };
					const before = await tx.get(notes, key);
					if (before === undefined) return "gone";
					if (before.version !== version) return "changed";
					tx.delete(notes, key);
					return "dropped";
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(notes, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
