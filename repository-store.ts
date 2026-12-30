// The store of the repositories a coordinated workspace's threads may work in beside its own folder (`RepositoryStore`):
// where people's copy of each is, what it is called and how threads work in it. A table of its own, beside the others.

import {
	bool,
	type Ctx,
	eq,
	type FacetHost,
	foldName,
	invalid,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { CoordinatorId, OWN_REPOSITORY, ProjectRepository, REPOSITORIES_MAX, RepositoryFacts } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { inOneLine } from "./words.ts";

const Of = obj({ coordinator: CoordinatorId });
const One = { coordinator: CoordinatorId, id: str() };

/** What came of adding one: it is `kept`, was `there` already, or there are as many as there may be (`full`). */
const Added = oneOf("kept", "there", "full");

const { machine, folder, name } = RepositoryFacts;

export const RepositoryStore = coordinatorPlugin.local("repositories", {
	version: 1,
	params: {},
	members: {
		/** A Coordinator's, by when they were added. */
		repositories: queries(ProjectRepository, { of: Of }),
		/** One, whoever's; `null` where it is gone. */
		one: method(obj({ id: str() }), union([ProjectRepository, nul()])),
		/** Adds one, unless the same folder is there; under a `name` no other has. */
		add: method(obj({ coordinator: CoordinatorId, machine, folder, name }), Added),
		/** Changes how threads work in one; `false` where it is gone. */
		change: method(obj({ ...One, base: opt(str()), setup: opt(str()) }), bool()),
		/** Drops one; `false` where it is gone. */
		drop: method(obj(One), bool()),
		clear: method(Of, nul()),
	},
});

const Repositories = coordinatorPlugin.table("project-repository", {
	version: 1,
	columns: {
		/** In the order they were added. */
		id: str(),
		coordinator: CoordinatorId,
		machine: str<MachineId>(),
		folder: str(),
		name: str(),
		base: str(),
		setup: str(),
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "id"] },
});

/** The repositories in the list of `coordinator`. */
export async function listedBy(
	coordinator: CoordinatorId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly ProjectRepository[]> {
	const { repositories } = await ctx.get(RepositoryStore, {});
	return (await repositories.of.page({ coordinator }, REPOSITORIES_MAX, ctx)).items;
}

/**
 * The repositories of `coordinator` that `names` name, each once, `undefined` the workspace's own; refused for a name
 * that isn't in its list.
 */
export async function mustKnow(
	{ coordinator }: { readonly coordinator: CoordinatorId },
	names: readonly string[],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly (ProjectRepository | undefined)[]> {
	if (names.length === 0) return [];
	const all = await listedBy(coordinator, ctx);
	const found = names.map((name) => {
		const isIt = (one: string) => foldName(one) === foldName(name);
		const listed = all.find((one) => isIt(one.name));
		if (listed !== undefined || isIt(OWN_REPOSITORY)) return listed;
		const known = [OWN_REPOSITORY, ...all.map(({ name }) => name)].join(", ");
		throw invalid("args", `coordinator: no repository "${name}" here: ${known}`);
	});
	return [...new Set(found)];
}

/** `wanted`, with a number after it where one of `taken` is called so, however it is written. */
function freeName(wanted: string, taken: readonly string[]): string {
	const names = new Set(taken.map(foldName));
	let name = wanted;
	for (let next = 2; names.has(foldName(name)); next++) name = `${wanted}-${next}`;
	return name;
}

/** Serves `RepositoryStore` on `host`. */
export function serveRepositoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(RepositoryStore, (_params, self) => {
		const repositories = self.table(Repositories);
		/** Those of `coordinator`: index `by_coordinator`. */
		const of = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Repositories)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.id);
		const shown = ({ coordinator: _, ...row }: ProjectRepository & { readonly coordinator: CoordinatorId }) => row;
		return {
			repositories: self.queries(repositories, { map: shown }, { of }),
			one: async (key, ctx) => {
				const row = await repositories.get(key, ctx);
				return row === undefined ? null : shown(row);
			},
			add: ({ coordinator, machine, folder, name }, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(repositories, of({ coordinator }), REPOSITORIES_MAX);
					if (items.some((row) => row.machine === machine && row.folder === folder)) return "there";
					if (items.length === REPOSITORIES_MAX) return "full";
					const free = freeName(inOneLine(name), [OWN_REPOSITORY, ...items.map(({ name }) => name)]);
					tx.put(repositories, { id: uuidv7(), coordinator, machine, folder, name: free, base: "", setup: "" });
					return "kept";
				}, ctx),
			change: ({ coordinator, id, ...changes }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(repositories, { id }))?.coordinator !== coordinator) return false;
					tx.update(repositories, { id }, changes);
					return true;
				}, ctx),
			drop: ({ coordinator, id }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(repositories, { id }))?.coordinator !== coordinator) return false;
					tx.delete(repositories, { id });
					return true;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(repositories, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
