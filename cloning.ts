// Cloning the project a new coordinated workspace is made with, before anything of it is made: with `gh`, which has the
// person's sign-in for private ones, else with git alone. It is cloned beside its place and moved there once it is whole,
// so one that was cut off is never taken for the project; a clone that is there already is used as it is.

import {
	appendedPath,
	BACKGROUND_CONTEXT,
	type Ctx,
	type FacetHost,
	FolderPath,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	TypedPath,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { isSameProject, type Wanted, wantedIn } from "./clone.ts";
import { addressesOf, type Ran, type Run, repositoryOf, wordsOf } from "./git.ts";
import { isGitHub, repositoryAt, troubleIn } from "./github.ts";
import { messages } from "./messages.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { gitOn } from "./worktrees.ts";

/** The folder in a person's home that projects go in where nobody chose one. */
const PROJECTS = "dev";

/** How long a clone may take, in seconds. */
const CLONE_SECONDS = 1_800;

/** Clones projects on the machines, for a workspace kind's `making`, which has only a `ctx`. */
export const Cloner = coordinatorPlugin.local("cloner", {
	version: 1,
	params: {},
	members: {
		/**
		 * Clones the project `repository` names (as typed) into folder `into` (left out: the usual one) of machine `machine`, as
		 * the server reaches that in `workspace`; answers the clone's folder. Whether the caller may is asked before.
		 */
		clone: method(
			obj({ workspace: WorkspaceId, machine: MachineId, into: opt(TypedPath), repository: str() }),
			FolderPath,
		),
	},
});

/** Serves the cloner. */
export function serveCloner(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Cloner, (_params, self) => {
		const connections = self.registry(MachineConnections);
		return {
			clone: async ({ workspace, machine, into, repository }, ctx) => {
				const wanted = wantedIn(repository);
				if (wanted === undefined)
					throw invalid(
						"args",
						"coordinator: name the project like owner/repository, or by its address at GitHub",
						{
							message: messages.message("cloneAddress"),
						},
					);
				const at = await reachMachine(await ctx.get(Things, {}), connections.value, workspace, machine, ctx);
				if (at === undefined) throw failed(wanted, "the computer can't be reached now");
				return cloned(at, into, wanted, ctx);
			},
		};
	});
}

/** The folder of the clone of `wanted` in `into` on machine `at`, made where it isn't there. */
async function cloned(
	at: MachineHost,
	into: string | undefined,
	wanted: Wanted,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<FolderPath> {
	const { env } = at;
	const { name } = wanted.repository;
	const usual = appendedPath(at.home, PROJECTS)!;
	if (into === undefined) must(wanted, await env.createDir(usual, { recursive: true }, ctx));
	const parent = must(wanted, await placedFolder(env, into ?? usual, ctx));
	const folder = appendedPath(parent, name)!;
	const run = gitOn(at, ctx, CLONE_SECONDS);
	if (await isThere(at, run, folder, wanted, ctx)) return must(wanted, await placedFolder(env, folder, ctx));
	const partial = appendedPath(parent, `.${name}.cloning-${crypto.randomUUID().slice(0, 8)}`)!;
	try {
		const ran = await clonedBy(run, wanted, partial, parent);
		if (ran.code !== 0) throw failed(wanted, wordsOf(ran));
		const moved = await env.renameFile(partial, folder, ctx);
		// Someone else may have cloned it meanwhile.
		if (!moved.ok && !(await isThere(at, run, folder, wanted, ctx))) throw failed(wanted, moved.error.message);
		return must(wanted, await placedFolder(env, folder, ctx));
	} finally {
		// Also after the page that asked is gone.
		await env.remove(partial, { recursive: true, force: true }, BACKGROUND_CONTEXT);
	}
}

/** Runs the clone of `wanted` into `folder`, which isn't there. */
async function clonedBy(run: Run, { repository, address }: Wanted, folder: string, cwd: string): Promise<Ran> {
	const { host, owner, name, ssh } = repository;
	if (!ssh && isGitHub(host)) {
		const ran = await run(["gh", "repo", "clone", `${host}/${owner}/${name}`, folder], cwd);
		const trouble = troubleIn(ran);
		if (trouble !== "missing" && trouble !== "signedOut") return ran;
	}
	return run(["git", "clone", "--", address, folder], cwd);
}

/** Whether `folder` is a clone of `wanted` already; refused where something else is there. */
async function isThere(at: MachineHost, run: Run, folder: string, wanted: Wanted, ctx: Ctx<PiRoamPrincipal>) {
	const found = await at.env.fileInfo(folder, ctx);
	if (!found.ok && found.error.code === "not_found") return false;
	must(wanted, found);
	const own = found.ok && found.value.kind === "file" ? undefined : await repositoryOf(run, folder);
	const addresses = own?.inside === "" ? await addressesOf(run, own.root, "") : [];
	const isIt = addresses.some((address) => {
		const repository = repositoryAt(address);
		return repository !== undefined && isSameProject(repository, wanted.repository);
	});
	if (isIt) return true;
	throw invalid("args", `coordinator: there is something else in ${folder}`, {
		message: messages.message("cloneTaken", folder),
	});
}

/** What a machine answered; refused with its words where it couldn't. */
function must<T>(
	wanted: Wanted,
	result:
		| { readonly ok: true; readonly value: T }
		| { readonly ok: false; readonly error: { readonly message: string } },
): T {
	if (result.ok) return result.value;
	throw failed(wanted, result.error.message);
}

/** What git says where it would have to ask who someone is: also of a project there isn't, so as not to tell. */
const NO_SIGN_IN = /could not read (Username|Password)|Authentication failed/i;

/** The refusal of a clone that failed, `why` in git's words. */
function failed({ repository: { owner, name } }: Wanted, why: string) {
	const project = `${owner}/${name}`;
	if (NO_SIGN_IN.test(why))
		return invalid("args", `coordinator: no ${project} without a sign-in: run gh auth login on the computer`, {
			message: messages.message("cloneSignIn", project),
		});
	return invalid("args", `coordinator: ${project} could not be cloned: ${why}`, {
		message: messages.message("cloneFailed", project, why),
	});
}
