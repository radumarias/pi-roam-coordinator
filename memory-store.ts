// The store of what a coordinated workspace remembers (`MemoryStore`): notes by name, however that is written. A table of
// its own, beside the others.

import {
	and,
	bool,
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
import { CoordinatorId, MEMORY_MAX, MemoryBy, MemoryInput, MemoryNote } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = obj({ coordinator: CoordinatorId, name: str() });

/**
 * What came of keeping a note: it is `kept`; `there` is one of its name already; that one `changed` since it was read, or
 * is gone; or there are as many as there may be (`full`).
 */
const Kept = oneOf("kept", "there", "changed", "full");

/** What came of keeping a note (see `Kept`). */
export type Kept = Static<typeof Kept>;

export const MemoryStore = coordinatorPlugin.local("memory", {
	version: 1,
	params: {},
	members: {
		/** A Coordinator's notes by name, and one. */
		notes: queries(MemoryNote, { of: Of, one: One }),
		/** Keeps a new note, or in place of the one of its name that is `over`, the version it was read as. */
		keep: method(obj({ coordinator: CoordinatorId, ...MemoryInput, by: MemoryBy, over: opt(str()) }), Kept),
		/** Drops one; `false` where there is none. */
		drop: method(One, bool()),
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
const keyOf = (name: string) => nameOf(name).toLowerCase();

/** A name, or a summary, in one line. */
export const nameOf = (name: string) => name.trim().replace(/\s+/g, " ");

/** Serves `MemoryStore` on `host`. */
export function serveMemoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(MemoryStore, (_params, self) => {
		const notes = self.table(Notes);
		return {
			notes: self.queries(
				notes,
				{
					// Cast: written by `keep` alone, whose schema checked it.
					map: ({ name, summary, text, by, at, version }) => {
						return { name, summary, text, by: by as MemoryNote["by"], at, version };
					},
				},
				{
					// The key.
					of: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Notes)
							.where((row) => eq(row.coordinator, coordinator))
							.orderBy((row) => row.key),
					one: ({ coordinator, name }: { coordinator: CoordinatorId; name: string }) =>
						query(Notes).where((row) => and(eq(row.coordinator, coordinator), eq(row.key, keyOf(name)))),
				},
			),
			keep: ({ coordinator, name, summary, text, by, over }, ctx) =>
				self.tx(async (tx) => {
					const key = keyOf(name);
					const before = await tx.get(notes, { coordinator, key });
					if (over === undefined && before !== undefined) return "there";
					if (over !== undefined && before?.version !== over) return "changed";
					if (before === undefined) {
						const of = query(Notes).where((row) => eq(row.coordinator, coordinator));
						if ((await tx.page(notes, of, MEMORY_MAX)).items.length === MEMORY_MAX) return "full";
					}
					const said = { name: nameOf(name), summary: nameOf(summary), text: text.trim(), by };
					tx.put(notes, { coordinator, key, ...said, at: epochNow(), version: uuidv7() });
					return "kept";
				}, ctx),
			drop: ({ coordinator, name }, ctx) =>
				self.tx(async (tx) => {
					const key = { coordinator, key: keyOf(name) };
					if ((await tx.get(notes, key)) === undefined) return false;
					tx.delete(notes, key);
					return true;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(notes, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
