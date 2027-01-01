// Cloning the project a new coordinated workspace is made with, before anything of it is made: with `gh`, which has the
// person's sign-in for private ones, else with git alone. It is cloned beside its place and moved there once it is whole,
// so one that was cut off is never taken for the project; a clone that is there already is used as it is.

import {
	appendedPath,
	BACKGROUND_CONTEXT,
	type Ctx,
	type FacetHost,
	FolderPath,
	forbidden,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { type FileError, OneThing, placedFolder, type Result } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, placedLocation } from "@earendil-works/pi-roam/v1/server/environments";
import type { LocationChoice, LocationChoiceInput } from "@earendil-works/pi-roam/v1/sessions";
import { PROJECTS, type Wanted, wantedIn } from "./clone.ts";
import type { CloneInput } from "./contract.ts";
import { addressesOf, asGh, cloneInto, isTop, withoutUpstream } from "./git.ts";
import { isGitHub, isSame, nameOf, type Repository, repositoryAt, troubleIn } from "./github.ts";
import { messages } from "./messages.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { ASK_SECONDS, ghOn, gitOn, hostOf, reached } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long a clone may take, in seconds. */
const CLONE_SECONDS = 1_800;

/** Keeps programs that ask for a password in a window from doing so: nobody may be there, and it would wait for them. */
const NO_WINDOW = { GIT_ASKPASS: "", GCM_INTERACTIVE: "never" };

/** Clones projects on the machines, for the workspace kind's `making`, which has only a `ctx`. */
const Cloner = coordinatorPlugin.local("cloner", {
	version: 1,
	params: {},
	members: {
		/**
		 * Clones the project `repository` names (as typed) into folder `into` (left out: the usual one) of machine `machine`,
		 * as the server reaches that in `workspace`; answers the clone's folder. Whether the caller may is asked before.
		 */
		clone: method(
			obj({ workspace: WorkspaceId, machine: MachineId, into: opt(FolderPath), repository: str() }),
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
				const at = await reached(connections.value, workspace, machine, ctx);
				if (at === undefined) throw failed(wanted, "the computer can't be reached now");
				return folderOf(at, into, wanted, ctx);
			},
		};
	});
}

/** The computer Pi runs on, where it is one to work on. */
export async function thisMachine(ctx: Root): Promise<MachineId | undefined> {
	const found = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	// Cast: the only thing of that kind; `""` where there is none.
	return found === "" ? undefined : (found as MachineId);
}

/**
 * Where a project is cloned into, as a location to be checked like any: a scratch choice for the usual folder, on
 * machine `usual` where that is given, else the computer Pi runs on.
 */
export async function cloneTarget({ into }: CloneInput, ctx: Root, usual?: MachineId): Promise<LocationChoiceInput> {
	if (into !== undefined) return { kind: "folder", location: into };
	const machine = usual ?? (await thisMachine(ctx));
	if (machine === undefined)
		throw forbidden("coordinator: no machine to clone on", { message: messages.message("noMachine") });
	return { kind: "scratch", machine };
}

/** Where the clone of `repository` is, made in `target` (see `cloneTarget`), which the caller may use. */
export async function cloned(
	workspace: WorkspaceId,
	repository: string,
	target: LocationChoiceInput,
	ctx: Root,
): Promise<LocationChoice & { readonly kind: "folder" }> {
	const { machine, folder: into } =
		target.kind === "folder"
			? await placedLocation(workspace, target.location, ctx)
			: { machine: target.machine, folder: undefined };
	const asked = { workspace, machine, repository, ...(into === undefined ? {} : { into }) };
	const folder = await (await ctx.get(Cloner, {})).clone(asked, ctx);
	return { kind: "folder", location: { machine, folder } };
}

/** The folder of the clone of `wanted` in `into` on machine `at`, made where it isn't there. */
async function folderOf(at: MachineHost, into: string | undefined, wanted: Wanted, ctx: Root): Promise<FolderPath> {
	const { env } = at;
	const { name } = wanted.repository;
	const usual = appendedPath(at.home, PROJECTS)!;
	if (into === undefined) must(wanted, await env.createDir(usual, { recursive: true }, ctx));
	const parent = must(wanted, await placedFolder(env, into ?? usual, ctx));
	if (into !== undefined && (await told(wanted, isCloneOf(at, parent, wanted, ctx), ctx))) return parent;
	const folder = appendedPath(parent, name)!;
	if (!(await isThere(at, folder, wanted, ctx))) {
		const partial = appendedPath(parent, `.${name}.cloning-${crypto.randomUUID().slice(0, 8)}`)!;
		let isMoved = false;
		try {
			await clone(at, wanted, partial, parent, ctx);
			const moved = await env.renameFile(partial, folder, ctx);
			isMoved = moved.ok;
			// Someone else may have cloned it meanwhile.
			if (!moved.ok && !(await isThere(at, folder, wanted, ctx))) throw failed(wanted, moved.error.message);
		} finally {
			// Also after the page that asked is gone.
			if (!isMoved) await env.remove(partial, { recursive: true, force: true }, BACKGROUND_CONTEXT);
		}
	}
	return must(wanted, await placedFolder(env, folder, ctx));
}

/**
 * Clones `wanted` into `folder`, which isn't there: through ssh where its address says so, else or where that can't with
 * `gh`, and at last with git by the project's page.
 */
async function clone(at: MachineHost, wanted: Wanted, folder: string, cwd: string, ctx: Root): Promise<void> {
	const { address, repository } = wanted;
	const { owner, name, ssh } = repository;
	const host = await told(wanted, hostOf(at, repository, ctx), ctx);
	const git = gitOn(at, ctx, CLONE_SECONDS, NO_WINDOW);
	// A clone may fail with its folder made, where the next would find it.
	const cleared = async () => must(wanted, await at.env.remove(folder, { recursive: true, force: true }, ctx));
	const byGit = async (from: string, settings: readonly string[]) => {
		const found = await told(wanted, cloneInto(git, cwd, from, folder, settings), ctx);
		if (found !== undefined) await cleared();
		return found;
	};
	if (ssh) {
		const found = await byGit(address, []);
		if (found === undefined) return;
		if (!isGitHub(host)) throw failed(wanted, found.why);
	}
	// Quiet, git says first what went wrong.
	const flags = ["--quiet", ...asGh(host, true)];
	const gh = ghOn(at, host, ctx, CLONE_SECONDS, NO_WINDOW);
	const ran = await gh(["gh", "repo", "clone", `${host}/${owner}/${name}`, folder, "--", ...flags], cwd);
	const trouble = troubleIn(ran);
	if (ran.code === -1) throw failed(wanted, trouble);
	if (trouble === "") return told(wanted, withoutUpstream(git, folder), ctx);
	await cleared();
	const isSignedIn = trouble !== "missing" && trouble !== "signedOut";
	const found = await byGit(`https://${host}/${owner}/${name}.git`, isSignedIn ? asGh(host, false) : []);
	if (found === undefined) return;
	// Signed in, `gh` knows better.
	if (isSignedIn) throw failed(wanted, trouble);
	if (!found.isUnknown) throw failed(wanted, found.why);
	throw invalid("args", `coordinator: no ${owner}/${name} without a sign-in: run gh auth login on the computer`, {
		message: messages.message("cloneSignIn", `${owner}/${name}`),
	});
}

/** Whether `folder` is a clone of `wanted` already; refused where something else is there. */
async function isThere(at: MachineHost, folder: string, wanted: Wanted, ctx: Root): Promise<boolean> {
	const found = await at.env.fileInfo(folder, ctx);
	if (!found.ok && found.error.code === "not_found") return false;
	if (must(wanted, found).kind !== "file" && (await told(wanted, isCloneOf(at, folder, wanted, ctx), ctx)))
		return true;
	throw invalid("args", `coordinator: there is something else in ${folder}`, {
		message: messages.message("cloneTaken", folder),
	});
}

/** Whether folder `folder` is a clone of `wanted`; throws git's words where that can't tell. */
async function isCloneOf(at: MachineHost, folder: string, wanted: Wanted, ctx: Root): Promise<boolean> {
	const run = gitOn(at, ctx);
	if (!(await isTop(run, folder))) return false;
	for (const address of await addressesOf(run, folder, "")) {
		const repository = repositoryAt(address);
		if (repository !== undefined && (await isSameProject(at, repository, wanted.repository, ctx))) return true;
	}
	return false;
}

/** Whether both are one project, by whatever names ssh's settings have for its server and it had at GitHub. */
async function isSameProject(at: MachineHost, one: Repository, other: Repository, ctx: Root): Promise<boolean> {
	const host = await hostOf(at, other, ctx);
	if ((await hostOf(at, one, ctx)) !== host) return false;
	const nameIn = ({ owner, name }: Repository) => `${owner}/${name}`;
	if (isSame(nameIn(one), nameIn(other))) return true;
	if (!isGitHub(host)) return false;
	const nameNow = async (repository: Repository) => {
		const ran = await ghOn(at, host, ctx, ASK_SECONDS)(nameOf({ ...repository, host }), at.home);
		return ran.code === 0 ? ran.out.trim() : undefined;
	};
	const [name, wanted] = await Promise.all([one, other].map(nameNow));
	return name !== undefined && wanted !== undefined && isSame(name, wanted);
}

/** What git or ssh told; refused with their words where they couldn't. */
async function told<T>(wanted: Wanted, asked: Promise<T>, ctx: Root): Promise<T> {
	try {
		return await asked;
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		throw failed(wanted, (error as Error).message);
	}
}

/** What a machine answered; refused with its words where it couldn't. */
function must<T>(wanted: Wanted, result: Result<T, FileError>): T {
	if (result.ok) return result.value;
	throw failed(wanted, result.error.message);
}

/** The refusal of a clone that failed, `why` in the words of what did. */
function failed({ repository: { owner, name } }: Wanted, why: string) {
	const project = `${owner}/${name}`;
	return invalid("args", `coordinator: ${project} could not be cloned: ${why}`, {
		message: messages.message("cloneFailed", project, why),
	});
}
