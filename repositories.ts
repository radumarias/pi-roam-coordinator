// The list of repositories a coordinated workspace's threads may work in beside its own folder, on the server
// (`repository-store.ts`): people add one by the folder it is in, or have it cloned from GitHub, set how threads work in
// it and drop it again. The set-up command runs on that computer with Pi's rights: adding and changing is for who may use it.

import { type Ctx, invalid, lastName, type PiRoamPrincipal, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer, placedLocation } from "@earendil-works/pi-roam/v1/server/environments";
import type { LocationChoice, LocationChoiceInput } from "@earendil-works/pi-roam/v1/sessions";
import { cloned, cloneTarget } from "./cloning.ts";
import { type AddRepository, REPOSITORIES_MAX, type SetRepository } from "./contract.ts";
import { repositoryOf } from "./git.ts";
import { messages } from "./messages.ts";
import { RepositoryStore } from "./repository-store.ts";
import type { Own } from "./standing.ts";
import { type Acting, asPerson } from "./threads.ts";
import { isRefText } from "./work.ts";
import { gitOn, reached } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

const ONLY_PEOPLE = "people say which repositories threads work in";

/** Refuses a person who may not use `machine` in the workspace. */
async function mustUse({ caller }: Acting, { place }: Own, machine: MachineId, root: Root): Promise<void> {
	checkMachine(machine, caller, await machineAnswer(await root.get(Things, {}), place, machine, caller, root));
}

/** Adds a repository (see `CoordinatorKind.addRepository`). */
export function addRepository(
	acting: Acting,
	opened: WorkspaceId,
	{ folder: chosen, clone }: AddRepository,
	ctx: Root,
): Promise<null> {
	const { coordinator } = acting;
	return asPerson(
		acting,
		opened,
		ONLY_PEOPLE,
		async (own, root) => {
			if ((chosen === undefined) === (clone === undefined))
				throw invalid("args", "coordinator: name either a folder or a project to clone");
			const { place } = own;
			const wanted: LocationChoiceInput =
				clone === undefined ? { kind: "folder", location: chosen! } : await cloneTarget(clone, root);
			const { machine } = wanted.kind === "folder" ? wanted.location : wanted;
			await mustUse(acting, own, machine, root);
			let at: LocationChoice =
				wanted.kind === "folder"
					? { kind: "folder", location: await placedLocation(place, wanted.location, root) }
					: wanted;
			if (clone !== undefined) at = await cloned(place, clone.repository, at, root);
			// Cast: only what is cloned begins without a folder.
			const { folder } = (at as LocationChoice & { readonly kind: "folder" }).location;
			const host = await reached(acting.keep(), place, machine, root);
			if (host === undefined) throw invalid("args", `coordinator: machine ${machine} can't be reached now`);
			// Each is one line of what the agents are told.
			if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(folder))
				throw invalid("args", "coordinator: a folder's name can't hold a line break", {
					message: messages.message("fileName"),
				});
			const isIn = await repositoryOf(gitOn(host, root), folder).catch((error: Error) => {
				throw invalid("args", `coordinator: git can't read ${folder}: ${error.message}`);
			});
			if (isIn === undefined)
				throw invalid("args", `coordinator: ${folder} is in no git repository with a commit`, {
					message: messages.message("repositoryNone", folder),
				});
			const name = lastName(folder) || folder;
			const store = await root.get(RepositoryStore, {});
			if ((await store.add({ coordinator, machine, folder, name }, root)) === "full")
				throw invalid("args", `coordinator: ${REPOSITORIES_MAX} repositories are listed, the most there may be`, {
					message: messages.message("repositoriesFull", REPOSITORIES_MAX),
				});
		},
		ctx,
	);
}

/** Changes how threads work in a repository (see `CoordinatorKind.setRepository`). */
export function setRepository(acting: Acting, opened: WorkspaceId, changes: SetRepository, ctx: Root): Promise<null> {
	const { coordinator } = acting;
	const { id, base } = changes;
	return asPerson(
		acting,
		opened,
		ONLY_PEOPLE,
		async (own, root) => {
			if (base !== undefined && base !== "" && !isRefText(base))
				throw invalid("args", `coordinator: "${base}" is no name for a branch`);
			const store = await root.get(RepositoryStore, {});
			const kept = await store.one({ id }, root);
			if (kept === null) throw gone();
			await mustUse(acting, own, kept.machine, root);
			if (!(await store.change({ coordinator, ...changes }, root))) throw gone();
		},
		ctx,
	);
}

/** Drops a repository from the list (see `CoordinatorKind.dropRepository`). */
export function dropRepository(acting: Acting, opened: WorkspaceId, id: string, ctx: Root): Promise<null> {
	const { coordinator } = acting;
	return asPerson(
		acting,
		opened,
		ONLY_PEOPLE,
		async (_own, root) => {
			if (!(await (await root.get(RepositoryStore, {})).drop({ coordinator, id }, root))) throw gone();
		},
		ctx,
	);
}

/** The refusal where someone dropped the repository. */
const gone = () =>
	invalid("args", "coordinator: there is no such repository in the list", {
		message: messages.message("repositoryGone"),
	});
