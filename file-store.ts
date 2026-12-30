// The store of the files and folders people added to a coordinated workspace (`FileStore`): where each is, what it is
// called and what it is for. Of the files themselves it keeps nothing. A table of its own, beside the others.

import {
	bool,
	eq,
	type FacetHost,
	method,
	nul,
	obj,
	oneOf,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { CoordinatorId, FILES_MAX, FileFacts, ProjectFile } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { inOneLine } from "./words.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = { coordinator: CoordinatorId, id: str() };

/** What came of adding a file: it is `kept`, was `there` already, or there are as many as there may be (`full`). */
const Added = oneOf("kept", "there", "full");

/** What came of saying what a file is for: it is `kept`, someone else said (`changed`) or dropped it (`gone`) meanwhile. */
const Described = oneOf("kept", "changed", "gone");

const { machine, path, kind, name } = FileFacts;

export const FileStore = coordinatorPlugin.local("files", {
	version: 1,
	params: {},
	members: {
		/** A Coordinator's files, by when they were added. */
		files: queries(ProjectFile, { of: Of }),
		/** Adds one, unless the same is there. */
		add: method(obj({ coordinator: CoordinatorId, machine, path, kind, name }), Added),
		/** Says what one is for, in place of what it `was`. */
		describe: method(obj({ ...One, was: str(), about: str() }), Described),
		/** Drops one; `false` where it is gone. */
		drop: method(obj(One), bool()),
		clear: method(Of, nul()),
	},
});

const Files = coordinatorPlugin.table("project-file", {
	version: 1,
	columns: {
		coordinator: CoordinatorId,
		/** In the order they were added. */
		id: str(),
		machine: str<MachineId>(),
		path: str(),
		kind: str<ProjectFile["kind"]>(),
		name: str(),
		about: str(),
	},
	key: ["coordinator", "id"],
	indexes: {},
});

/** Serves `FileStore` on `host`. */
export function serveFileStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FileStore, (_params, self) => {
		const files = self.table(Files);
		/** Those of `coordinator`: the key. */
		const of = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Files)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.id);
		return {
			files: self.queries(files, { map: ({ coordinator: _, ...row }) => row }, { of }),
			add: ({ coordinator, name, ...file }, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(files, of({ coordinator }), FILES_MAX);
					if (items.some(({ machine, path }) => machine === file.machine && path === file.path)) return "there";
					if (items.length === FILES_MAX) return "full";
					tx.put(files, { coordinator, id: uuidv7(), ...file, name: inOneLine(name), about: "" });
					return "kept";
				}, ctx),
			describe: ({ coordinator, id, was, about }, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(files, { coordinator, id });
					if (before === undefined) return "gone";
					const said = inOneLine(about);
					if (before.about !== was && before.about !== said) return "changed";
					tx.put(files, { ...before, about: said });
					return "kept";
				}, ctx),
			drop: (key, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(files, key)) === undefined) return false;
					tx.delete(files, key);
					return true;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(files, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
