// Threads' own branches and folders on the server. A thread that changes code in a workspace whose folder is a git
// repository starts with its folder still empty (`planned`); one loop (`serveWork`) then makes it ready: it gets what is
// new from the remote, adds the folder on the thread's branch, runs the set-up command and tells the thread its task
// with where it is. What was asked for is stored, so a restart goes on with it. The same loop takes folders away: an
// archived or deleted thread's at once, a resolved one's after a while, never one holding what is nowhere else. A
// thread that goes on later gets its folder back before its first tool runs (`ready`).
//
// Commands run as the server, on the machine the threads work on, with the rights of Pi there.

import {
	appendedPath,
	type Caller,
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	type FacetHost,
	forbidden,
	type Host,
	invalid,
	lastName,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
	sleep,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { placedFolder, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineHost,
	type MachineKeep,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { type LocationChoiceInput, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { mayWorkOn, workPlace } from "./beginning.ts";
import type { Bell } from "./bell.ts";
import {
	type CoordinatorId,
	isOver,
	OWN_REPOSITORY,
	type ProjectRepository,
	REPOSITORIES_EACH,
	type ThreadFolder,
	type WorkSettings,
	type WorkShown,
} from "./contract.ts";
import { FollowStore, NO_FOLLOWS_SET } from "./follow-store.ts";
import {
	addFolder,
	addressesOf,
	atRemote,
	baseOf,
	branchAt,
	type Fetched,
	fetched,
	hasBranch,
	heldIn,
	isFolderOf,
	pushedAs,
	type Ran,
	type Run,
	remoteOf,
	removeFolder,
	repositoryOf,
} from "./git.ts";
import { hostIn, isGitHub, isGitHubs, projectKey, pullText, type Repository, repositoryAt } from "./github.ts";
import { notify } from "./notify.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { NO_PULLS_SET, PullStore, type StoredPull } from "./pull-store.ts";
import { mustKnow, RepositoryStore } from "./repository-store.ts";
import { isBusy, isPaused, type Known, type Own, ownOf, placed, pullsOf, rowsOf, sessionsAt } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { send } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { BEFORE_ALL } from "./words.ts";
import {
	besideAgainText,
	besideNoneText,
	besideText,
	branchFor,
	FIRST_WORK,
	folderText,
	isDue,
	isMadeFor,
	isRefText,
	RETRY_MS,
	type SetUp,
	setupText,
	slugOf,
	type ThreadNow,
} from "./work.ts";
import { calledIn, firstOf, type StoredFolder, toSay, WorkStore } from "./work-store.ts";

type Root = Ctx<PiRoamPrincipal>;
type Store = Reference<typeof WorkStore>;

/** What threads' folders need beside the Coordinator's: their store, the machines, and the loop's bell. */
export type Working = { readonly work: Store; readonly keep: () => MachineKeep; readonly bell: Bell };

/** How long git may take, how long it may wait for the remote's answer, and for all that is new there, in seconds. */
const GIT_SECONDS = 300;
export const ASK_SECONDS = 60;
const FETCH_SECONDS = 1_800;

/** How long the set-up command may take, in seconds, and how much of the end of what it says is kept. */
const SETUP_SECONDS = 1_800;
const SETUP_SAID = 2_000;

/** The most kept of what git says. */
const SAID_MAX = 1_000_000;

/** Runs `command` on a machine (`Ran` says how it ended). `last`: only so much of the end of what it says is kept. */
export async function ranOn(
	{ env }: MachineHost,
	command: string | readonly string[],
	options: { readonly cwd: string; readonly timeout: number; readonly env: Record<string, string> },
	last: number,
	ctx: Root,
): Promise<Ran> {
	const said = { stdout: "", stderr: "" };
	const onOutput = (text: string, _ctx: unknown, { stream }: { readonly stream: "stdout" | "stderr" }) => {
		said[stream] = (said[stream] + text).slice(-last);
	};
	const result = await env.exec(command, { ...options, onOutput }, ctx);
	ctx.abortSignal?.throwIfAborted();
	const { stdout: out, stderr: err } = said;
	if (result.ok) return { code: result.value.exitCode, out, err };
	const { code, message } = result.error;
	// There is no such program, or the machine is out of reach: one that still tells of folders isn't.
	const answers = code === "spawn_error" && (await env.fileInfo(options.cwd, ctx));
	const missing = answers !== false && (answers.ok || answers.error.code === "not_found");
	return { code: missing ? 127 : -1, out, err: err || message };
}

/** Git on machine `at`, `more` added to its environment: it never asks for a password, as nobody would see it. */
export function gitOn(
	at: MachineHost,
	ctx: Root,
	timeout = GIT_SECONDS,
	more: Record<string, string> = {},
	most = SAID_MAX,
): Run {
	const env = { GIT_TERMINAL_PROMPT: "0", SSH_ASKPASS_REQUIRE: "never", LC_ALL: "C", ...more };
	return (argv, cwd) => ranOn(at, argv, { cwd, timeout, env }, most, ctx);
}

/** What `gh` answers someone who isn't signed in. */
const SIGNED_OUT = 4;

/**
 * `gh` on machine `at` for what is on server `host`, and the git it runs itself. One GitHub doesn't run it asks only
 * where someone signed in to it there, else it answers as signed out.
 */
export function ghOn(
	at: MachineHost,
	host: string,
	ctx: Root,
	timeout: number,
	more: Record<string, string> = {},
	most = SAID_MAX,
): Run {
	const run = gitOn(at, ctx, timeout, { GH_PROMPT_DISABLED: "1", NO_COLOR: "1", ...more }, most);
	if (isGitHubs(host)) return run;
	return async (argv, cwd) => {
		const known = await run(["gh", "auth", "status", "--hostname", host], cwd);
		// It names the server before what it finds of each account there; one that is of no use fails that, too.
		if (`${known.err}\n${known.out}`.split("\n").some((line) => line.trim() === host)) return run(argv, cwd);
		return known.code === -1 || known.code === 127 ? known : { ...known, code: SIGNED_OUT };
	};
}

/**
 * A machine as the server reaches it from `place`; none where it can't, also since the machine is not to be used there.
 * To take folders away (`clearing`) it may be reached from Pi too: the place may be archived or gone.
 */
export async function reached(
	keep: MachineKeep,
	place: WorkspaceId,
	machine: StoredFolder["machine"],
	ctx: Root,
	clearing = false,
): Promise<MachineHost | undefined> {
	const things = await ctx.get(Things, {});
	for (const from of [place, ...(clearing ? [await things.pi({}, ctx)] : [])])
		try {
			const at = await reachMachine(things, keep, from, machine, ctx);
			if (at !== undefined) return at;
		} catch {
			ctx.abortSignal?.throwIfAborted();
		}
	return undefined;
}

/** The settings where nobody set anything. */
const UNSET = { ...FIRST_WORK, setupMachine: "" };

/** How `coordinator`'s threads work on code, and where the set-up command may run (`""`: nowhere). */
async function settingsOf(store: Store, coordinator: CoordinatorId, ctx: Root) {
	return (await store.settings.one.page({ coordinator }, 1, ctx)).items[0] ?? UNSET;
}

/** How threads work in the repository of `row`, also in one that isn't in the list any more. */
async function settingsFor(store: Store, { coordinator, repository }: StoredFolder, ctx: Root) {
	if (repository === "") return settingsOf(store, coordinator, ctx);
	const found = await (await ctx.get(RepositoryStore, {})).one({ id: repository }, ctx);
	// Who sets the command may use that machine.
	return found === null ? UNSET : { base: found.base, setup: found.setup, setupMachine: found.machine };
}

/** All folders of thread `session`, the one it works in first. */
export async function allFoldersOf(store: Store, session: SessionId, ctx: Root): Promise<readonly StoredFolder[]> {
	return (await store.folders.ofSessions.page({ sessions: [session] }, REPOSITORIES_EACH, ctx)).items;
}

/** The folder of thread `session` it works in, where it has one. */
export async function folderOf(store: Store, session: SessionId, ctx: Root): Promise<StoredFolder | undefined> {
	return firstOf(await allFoldersOf(store, session, ctx));
}

/** Folder `id`, where it is still known. */
async function folderRow(store: Store, id: string, ctx: Root): Promise<StoredFolder | undefined> {
	return (await store.folders.one.page({ id }, 1, ctx)).items[0];
}

/** Refuses who may not use `machine` in the workspace: what is set for it runs there. */
export async function mustUse(caller: Caller, { place }: Own, machine: Location["machine"], ctx: Root): Promise<void> {
	checkMachine(machine, caller, await machineAnswer(await ctx.get(Things, {}), place, machine, caller, ctx));
}

/** Refuses a `base` that can't name a branch; `""`, or left out, is none. */
export function mustBeBranch(base = ""): void {
	if (base !== "" && !isRefText(base)) throw invalid("args", `coordinator: "${base}" is no name for a branch`);
}

/** Changes how threads work on code: a person's to do, who may use the machine the set-up command runs on. */
export async function setWork(
	{ coordinator, work, caller }: Pick<Known, "coordinator"> & Pick<Working, "work"> & { readonly caller: Caller },
	own: Own,
	{ drafts, follows, ...changes }: Partial<WorkSettings> & { readonly drafts?: boolean; readonly follows?: boolean },
	ctx: Root,
): Promise<null> {
	if (caller.kind !== "person") throw forbidden("coordinator: a person sets how threads work on code");
	if (drafts !== undefined) await (await ctx.get(PullStore, {})).set({ coordinator, drafts }, ctx);
	if (follows !== undefined) await (await ctx.get(FollowStore, {})).set({ coordinator, follows, at: epochNow() }, ctx);
	const { base, prefix, setup } = changes;
	mustBeBranch(base);
	// What follows it makes it a whole name.
	if (prefix !== undefined && prefix !== "" && !isRefText(`${prefix}x`))
		throw invalid("args", `coordinator: "${prefix}" is no beginning of a branch's name`);
	if (setup === undefined || setup.trim() === "") return work.set({ coordinator, ...changes }, ctx);
	const found = await workPlace(own, ctx);
	if (found === undefined)
		throw invalid("args", "coordinator: threads here work in no folder, so there is none to set up");
	const { machine } = found.location;
	await mustUse(caller, own, machine, ctx);
	return work.set({ coordinator, ...changes, setupMachine: machine }, ctx);
}

/** The folder in a person's home that threads' folders go in. */
const FOLDERS = ".pi-coordinator";

/** A thread's branch and folders to be: their rows, the one its session works in first, and where that is. */
export type Planned = {
	readonly ids: readonly [string, ...string[]];
	readonly branch: string;
	readonly location: LocationChoiceInput;
};

/** How long a machine may take to answer where only what changes no code would work on it. */
const BESIDE_MS = 5_000;

/** What such a thread names, and whether it `needs` what is there. */
type BesideOwn = { readonly repositories?: readonly string[]; readonly needs?: boolean };

/**
 * Where a thread without a folder of its own works: `shared` with others there, at `location` where Roam doesn't put it
 * there by itself, which is with the coordinator. In an empty one where that can't be told now, which does for most of
 * what changes no code; refused then where it `needs` what is there. One that names `repositories` works in the first.
 */
export async function besideOwn(
	{ keep }: Pick<Working, "keep">,
	own: Own,
	ctx: Root,
	{ repositories = [], needs = false }: BesideOwn = {},
): Promise<{ readonly shared: boolean; readonly location?: LocationChoiceInput }> {
	const [listed] = await mustKnow(own, repositories, ctx);
	const found =
		listed === undefined ? await workPlace(own, ctx) : { location: await placeOf(own, listed, ctx), own: true };
	if (found?.own !== true) return { shared: found !== undefined };
	const { location } = found;
	const isThere = async () => {
		const at = await reached(keep(), own.place, location.machine, ctx);
		return at !== undefined && (await placedFolder(at.env, location.folder, ctx)).ok;
	};
	// Whatever else is started or told waits for this.
	const shared = (await Promise.race([isThere(), sleep(BESIDE_MS, ctx)])) === true;
	if ((needs || repositories.length > 0) && !shared)
		throw invalid("args", `coordinator: the folder ${location.folder} can't be reached now`);
	return shared ? { shared, location: { kind: "folder", location } } : { shared };
}

/** Where people's copy of a repository of the list is; refused where threads can't work there. */
async function placeOf(own: Own, { name, machine, folder }: ProjectRepository, ctx: Root): Promise<Location> {
	if (!(await mayWorkOn(own, machine, ctx)))
		throw invalid("args", `coordinator: agents here may not use the computer the repository "${name}" is on`);
	// Cast: a full path as the machine spells it (`repositories.ts`).
	return { machine, folder: folder as Location["folder"] };
}

/** Where a thread gets a folder: the repository as git has it, its id and name in the list (`""`: the workspace's own). */
type Source = NonNullable<Awaited<ReturnType<typeof repositoryFor>>> & Pick<StoredFolder, "repository" | "called">;

/**
 * The repositories `names` names, the workspace's own for none, each once; none where the own folder is in none and is
 * not named. Refused where a thread can't work in all of them now, which then holds for every new one that names them.
 */
export async function repositoriesFor(
	known: Pick<Working, "keep">,
	own: Own,
	names: readonly string[],
	ctx: Root,
): Promise<readonly Source[]> {
	const sourceOf = async (listed: ProjectRepository): Promise<Source> => {
		const { id, name } = listed;
		const { machine, folder } = await placeOf(own, listed, ctx);
		const at = await reached(known.keep(), own.place, machine, ctx);
		if (at === undefined)
			throw invalid("args", `coordinator: the computer the repository "${name}" is on can't be reached now`);
		const found = await repositoryOf(gitOn(at, ctx), folder).catch((error: Error) => {
			throw invalid("args", `coordinator: git can't read the repository "${name}" in ${folder}: ${error.message}`);
		});
		if (found === undefined)
			throw invalid("args", `coordinator: ${folder} is in no git repository any more ("${name}")`);
		return { at, machine, ...found, repository: id, called: name };
	};
	const ownSource = async () => {
		const found = await repositoryFor(known, own, ctx);
		return found && { ...found, repository: "", called: "" };
	};
	if (names.length === 0) {
		const found = await ownSource();
		return found === undefined ? [] : [found];
	}
	const wanted = await mustKnow(own, names, ctx);
	const found = await Promise.all(wanted.map((listed) => (listed === undefined ? ownSource() : sourceOf(listed))));
	const sources: Source[] = [];
	for (const source of found) {
		if (source === undefined)
			throw invalid(
				"args",
				"coordinator: this workspace's own folder, where its threads work, is in no git repository",
			);
		if (source.machine !== (sources[0] ?? source).machine)
			throw invalid("args", "coordinator: these repositories are on different computers, and a thread works on one");
		// Several places in one working copy are one: it gets all of it.
		if (!sources.some(({ root }) => root === source.root)) sources.push(source);
	}
	if (sources.length > 1) await mustDiffer(sources, ctx);
	return sources;
}

/**
 * Refuses two copies of one project: a branch of one name would be one in both working copies of a repository, and one
 * pull request in both clones of one at GitHub. Where a clone is of can't always be told, which is no reason.
 */
async function mustDiffer(sources: readonly Source[], ctx: Root): Promise<void> {
	const seen = new Map<string, string>();
	const placed = sources.map(async ({ at, root }) => {
		const found = await repositoryOfRemote(at, root, "", ctx).catch(() => undefined);
		ctx.abortSignal?.throwIfAborted();
		return found === undefined ? undefined : projectKey(found);
	});
	for (const [index, project] of (await Promise.all(placed)).entries()) {
		const { common, called } = sources[index]!;
		const name = called || OWN_REPOSITORY;
		for (const key of [common, ...(project === undefined ? [] : [project])]) {
			const other = seen.get(key) ?? name;
			if (other !== name)
				throw invalid("args", `coordinator: "${other}" and "${name}" are copies of one project: name one of them`);
			seen.set(key, name);
		}
	}
}

/**
 * The repository the folder threads work in is part of, and its machine; none where that is in none. Refused where that
 * can't be told now, which then holds for every new thread that changes code.
 */
export async function repositoryFor({ keep }: Pick<Working, "keep">, own: Own, ctx: Root) {
	const found = await workPlace(own, ctx);
	if (found === undefined) return undefined;
	const { machine, folder: people } = found.location;
	const at = await reached(keep(), own.place, machine, ctx);
	if (at === undefined)
		throw invalid("args", "coordinator: the machine this workspace's folder is on can't be reached now");
	// The one Roam made may be gone, and needs no git that works.
	const isMade = found.own && isMadeFor(own.session, people);
	if (found.own && (await isMissing(at, { folder: people }, ctx))) {
		if (isMade) return undefined;
		throw invalid("args", `coordinator: the coordinator's folder ${people} isn't there now`);
	}
	const repository = await repositoryOf(gitOn(at, ctx), people).catch((error: Error) => {
		if (isMade) return undefined;
		throw invalid("args", `coordinator: git can't tell whether ${people} is in a repository: ${error.message}`);
	});
	return repository === undefined ? undefined : { at, machine, ...repository };
}

/**
 * A branch and an empty folder for a new thread named `title` in each of the repositories `names` names (see
 * `repositoriesFor`); none where it works in no git repository.
 * Refused where that can't be told now: the thread would work in the people's own copy. Its session is made next, and
 * recorded by `work.own`: until then the rows alone know of the folders.
 */
export async function planned(
	known: Known & Working,
	own: Own,
	title: string,
	names: readonly string[],
	ctx: Root,
): Promise<Planned | undefined> {
	const { coordinator, work } = known;
	const [first, ...others] = await repositoriesFor(known, own, names, ctx);
	if (first === undefined) return undefined;
	const { prefix } = await settingsOf(work, coordinator, ctx);
	const id = newFolderId();
	// Of one name in all of them, as people look for it.
	const branch = branchFor(prefix, title, id);
	const ids: [string, ...string[]] = [id];
	try {
		const { machine } = first;
		const works = await plannedIn(known, own, first, { id, title, branch, beside: "" }, ctx);
		for (const other of others) {
			const one = newFolderId();
			ids.push(one);
			await plannedIn(known, own, other, { id: one, title, branch, beside: id }, ctx);
		}
		return { ids, branch, location: { kind: "folder", location: { machine, folder: works } } };
	} catch (error) {
		await givenUp(work, ids, ctx);
		throw error;
	}
}

const newFolderId = () => crypto.randomUUID().slice(0, 8);

/** Has folders `ids` go at once, as no thread came of them: tried again, each time would leave more. */
export async function givenUp(work: Store, ids: readonly string[], ctx: Root): Promise<void> {
	for (const id of ids) await work.change({ id, at: BEFORE_ALL }, ctx);
}

/** An empty folder in one repository for a new thread; where in it that works. */
async function plannedIn(
	{ coordinator, work }: Known & Working,
	own: Own,
	{ at, machine, root, inside, repository, called }: Source,
	{ id, title, branch, beside }: Pick<StoredFolder, "id" | "branch" | "beside"> & { readonly title: string },
	ctx: Root,
): Promise<string> {
	const name = slugOf(lastName(root));
	const folder = appendedPath(at.home, `${FOLDERS}/${name}/${branchFor("", title, id)}`)!;
	const works = appendedPath(folder, inside)!;
	const made = await at.env.createDir(works, { recursive: true }, ctx);
	if (!made.ok) throw invalid("args", `coordinator: no folder for the thread could be made: ${made.error.message}`);
	// As the machine spells it, which is how git lists it.
	const real = await placedFolder(at.env, folder, ctx);
	if (!real.ok)
		throw invalid("args", `coordinator: the folder made for the thread can't be used: ${real.error.message}`);
	const row = { id, coordinator, place: own.place, session: "", name: title, machine, root, inside, branch, base: "" };
	const which = { beside, repository, called };
	const fresh = {
		state: "making",
		why: "",
		prepared: false,
		archived: false,
		private: false,
		deleted: false,
		added: false,
		on: branch,
		news: "",
		due: false,
		saying: 0,
		texts: [] as string[],
		sent: 0,
		took: "",
	} as const;
	await work.add({ ...row, ...which, ...fresh, folder: real.value, at: epochNow() }, ctx);
	return works;
}

/** Whether a thread must wait for its folder before it hears anything: it isn't there, or something waits already. */
export function mustPrepare({ state, texts }: StoredFolder): boolean {
	return texts.length > 0 || !(state === "ready" || state === "kept");
}

/**
 * The folders as `Coordinator.folders` gives them: `here` the sessions the caller sees, `away` the archived ones they
 * may bring back.
 */
export function shownFolders(
	rows: readonly StoredFolder[],
	here: ReadonlySet<string>,
	away: ReadonlySet<string>,
): ThreadFolder[] {
	return rows.flatMap((row) => {
		const { session, name, on, base, folder, state, why, beside } = row;
		// One deleted for good is on nobody's list any more: whoever it wasn't Private to may see what it left.
		const shown = here.has(session) || away.has(session) || (row.deleted && !row.private);
		if (state === "making" || !shown) return [];
		const at = { session: here.has(session) ? session : "", repository: calledIn(row), beside: beside !== "" };
		return [{ ...at, name, branch: on, base, folder, state, why }];
	});
}

/** How threads work on code as `Coordinator.work` gives it. */
export function shownWork(
	row: typeof UNSET = UNSET,
	{ drafts }: { readonly drafts: boolean } = NO_PULLS_SET,
	{ follows }: { readonly follows: boolean } = NO_FOLLOWS_SET,
): WorkShown {
	const { base, prefix, setup, setupMachine } = row;
	return { base, prefix, setup, setupOff: setup !== "" && setupMachine === "", drafts, follows };
}

/** How long a thread goes on without a folder beside its own that couldn't be made, until that is tried again. */
const AGAIN_MS = 60_000;

/** How often a thread waiting for its folder looks. */
const LOOK_MS = 250;

/**
 * Waits until all of thread `session`'s own folders are ready, having one made again where it is gone; refused where it can't be.
 * Gives what the thread is to know of it before it goes on, once. What waits to be said to it is not its business; nor
 * is the folder for one that works elsewhere (`at`) by now.
 */
export async function ready(
	{ work, keep, bell }: Working,
	session: SessionId,
	at: Location | null | undefined,
	ctx: Root,
): Promise<string> {
	for (let asked = false; ; ) {
		const all = await allFoldersOf(work, session, ctx);
		const row = firstOf(all);
		if (row === undefined || (at !== undefined && !all.some((one) => worksIn(one, at)))) return "";
		const { id, state, why } = row;
		const isThere = (one: StoredFolder) => one.state === "ready" || one.state === "kept";
		const isOneLost = async () => {
			// Those beside it are made ready with it. One it was told to go on without is tried again after a while.
			const isLeft = ({ state, at }: StoredFolder) => state === "failed" && epochNow() < at + AGAIN_MS;
			const its = row.sent === 0 ? all : all.filter((one) => !isLeft(one));
			if (!its.every(isThere)) return true;
			const at = await reached(keep(), row.place, row.machine, ctx);
			// Deleted by hand, it is made again as one that is gone; that is refused for one with files in it.
			return (await Promise.all(its.map((one) => isLost(at, one, ctx)))).includes(true);
		};
		const missing = isThere(row) && !asked && (await isOneLost());
		if (state === "ready" && !missing) {
			for (const { id, state } of all)
				if (state === "kept") await work.move({ id, from: state, to: "ready", why: "" }, ctx);
			for (const { id, news } of all) if (news !== "") await work.change({ id, news: "" }, ctx);
			return newsIn(all);
		}
		if (state === "kept" && !missing) await work.move({ id, from: state, to: "ready", why: "" }, ctx);
		else if (asked && state === "failed")
			throw invalid("args", `coordinator: this thread has no folder to work in: ${why}`);
		else {
			if (state !== "preparing") await work.move({ id, from: state, to: "preparing" }, ctx);
			if (!asked) bell.ring();
			asked = true;
			await sleep(LOOK_MS, ctx);
		}
	}
}

/** What a thread is to know of its folders, the one it works in first. */
const newsIn = (all: readonly StoredFolder[]) => all.flatMap(({ news }) => (news === "" ? [] : [news])).join("\n\n");

/** Whether a thread works in its own folder. */
function worksIn({ machine, folder }: StoredFolder, at: Location | null): boolean {
	return (
		at?.machine === machine &&
		(at.folder === folder || (/^[\\/]/.test(at.folder.slice(folder.length)) && at.folder.startsWith(folder)))
	);
}

/** Whether a folder is certainly not there, or no working copy of its repository any more: git may have left a part. */
async function isLost(at: MachineHost | undefined, row: StoredFolder, ctx: Root): Promise<boolean> {
	if (at === undefined) return false;
	if (await isMissing(at, row, ctx)) return true;
	return !(await isFolderOf(gitOn(at, ctx), row.root, row.folder).catch(() => true));
}

/** Whether a folder is certainly not there: not for a machine that can't tell now. */
async function isMissing(
	at: MachineHost | undefined,
	{ folder }: Pick<StoredFolder, "folder">,
	ctx: Root,
): Promise<boolean> {
	const found = await at?.env.fileInfo(folder, ctx);
	return found?.ok === false && found.error.code === "not_found";
}

/** How often the loop looks at the folders without being woken. */
const LOOP_MS = 10_000;

/** What seeing to folders needs of the plugin. */
type Given = {
	readonly turns: Turns;
	readonly bell: Bell;
	/** Delivers the reports a Coordinator has. */
	readonly deliver: (known: Known, root: Root) => Promise<void>;
	/** Sends a thread words as the coordinator. */
	readonly send: typeof send;
};

/** What the loop keeps while the plugin runs, beside the store. */
type Seeing = Given & {
	readonly keep: () => MachineKeep;
	/** The fetches under way, by machine, repository, remote and branch: threads started together share one. */
	readonly fetches: Map<string, Promise<Fetched>>;
	/** Until when no folder is taken away on a machine that couldn't be reached. */
	readonly away: Map<string, number>;
};

/** Makes folders ready and takes them away, for as long as the plugin runs (see the file's head). */
export function serveWork(host: FacetHost<PiRoamPrincipal>, given: Given): void {
	contribute(host, coordinatorPlugin.id("work-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			const seeing: Seeing = { ...given, keep: () => connections.value, fetches: new Map(), away: new Map() };
			/** The threads whose folders are seen to now: one thing at a time each, beside each other. */
			const under = new Map<string, Promise<void>>();
			try {
				for (;;) {
					const { host } = runtime.value;
					const found = Map.groupBy(await toDo(host, seeing, under, ctx), ([row]) => groupOf(row));
					for (const [group, all] of found) {
						const seen = (async () => {
							let again = false;
							for (const [row, act] of all) again = (await seeTo(host, seeing, row, act, ctx)) || again;
							under.delete(group);
							if (again) given.bell.ring();
						})();
						under.set(group, seen);
					}
					await given.bell.wait(LOOP_MS, ctx);
				}
			} finally {
				await Promise.allSettled(under.values());
			}
		});
		return {};
	});
}

/** What the folders of one thread have in common: the id of the first. */
const groupOf = ({ id, beside }: StoredFolder) => beside || id;

/** Runs code as the server, each time in a scope of its own. */
type ServerHost = Pick<Host<PiRoamPrincipal>, "root">;

/** What is done about a folder. */
type Act = (known: Known & Working, seeing: Seeing, row: StoredFolder, ctx: Root) => Promise<void>;

/**
 * The folders to see to now but those `under` way, each with what to do. One look reads a Coordinator's threads once,
 * however many folders they have. What can't be read now is made up for by the next look.
 */
async function toDo(host: ServerHost, seeing: Seeing, under: ReadonlyMap<string, unknown>, ctx: Root) {
	const found: (readonly [StoredFolder, Act])[] = [];
	const looked = async <T>(look: (root: Root) => Promise<T>): Promise<T | undefined> => {
		try {
			return await host.root(look, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			reportError("coordinator: looking at the threads' folders", error, ctx);
			return undefined;
		}
	};
	const rows = (await looked(standingFolders)) ?? [];
	// One beside another is made ready with that.
	for (const row of rows)
		if (row.state === "preparing" && row.beside === "" && !under.has(groupOf(row))) found.push([row, prepare]);
	for (const [coordinator, its] of Map.groupBy(rows, (row) => row.coordinator))
		await looked(async (root) => {
			const known = { store: await root.get(CoordinatorStore, {}), coordinator, turns: seeing.turns };
			const work = await root.get(WorkStore, {});
			const threads = await threadsOf(known, its, root);
			const home = (await coordinatorRow(known, root))?.place;
			for (const row of its) {
				const thread = threads.get(row.id);
				if (thread !== undefined && thread.private !== row.private)
					await work.change({ id: row.id, private: thread.private }, root);
				if (thread !== undefined && thread.place !== null && thread.place !== row.place)
					await followed(known, work, row, thread.place, root);
				if (row.state === "preparing" || under.has(groupOf(row))) continue;
				const moved = home !== undefined && row.place !== home && !row.deleted;
				if (thread !== undefined && row.archived) await isBack(work, row, thread.resolved, root);
				else if (row.state === "ready" && row.due && mayHear(thread)) found.push([row, prepare]);
				else if (
					isDue({ ...row, moved }, thread, epochNow()) &&
					!((seeing.away.get(row.machine) ?? 0) > epochNow())
				)
					found.push([row, takenAway]);
			}
		});
	return found;
}

/**
 * Whether a thread may be told now what waits for it: not while Private, paused or elsewhere, and not behind what it does now,
 * as a Stop of that would drop it.
 */
function mayHear(thread: Thread | undefined): boolean {
	return thread?.here === true && !thread.private && !thread.paused && !thread.resolved && !thread.busy;
}

/** The folders there may be something to do about. */
async function standingFolders(root: Root): Promise<readonly StoredFolder[]> {
	const { folders } = await root.get(WorkStore, {});
	const rows: StoredFolder[] = [];
	let after: string | undefined;
	do {
		const page = await folders.standing.page({}, 200, root, after === undefined ? {} : { after });
		rows.push(...page.items);
		after = page.next;
	} while (after !== undefined);
	return rows;
}

/** A folder's thread now, with where it is and whether all work there is paused. */
export type Thread = ThreadNow & {
	readonly private: boolean;
	readonly place: WorkspaceId | null;
	readonly paused: boolean;
};

/** The threads folders `rows` are for, by the folder's id, as `isDue` asks; none for one archived, deleted or never made. */
export async function threadsOf(known: Known, rows: readonly StoredFolder[], ctx: Root) {
	const own = await coordinatorRow(known, ctx);
	// Its Coordinator deleted, or its workspace archived: each is looked for by itself.
	const there = own !== undefined && (await placed(own.place, ctx)) !== undefined;
	// Cast: `""` until it is made, else the id the store was given.
	const live = there ? await sessionsAt({ ...own, session: own.session as SessionId }, ctx) : [];
	const here = new Map(live.map((one) => [one.session as string, one]));
	const sessions = new Set(rows.map(({ session }) => session));
	const theirs = live.flatMap(({ session }) => (sessions.has(session) ? [session] : []));
	const [notes, pulls, paused] = await Promise.all([
		rowsOf(known, theirs, ctx),
		pullsOf(theirs, ctx),
		isPaused(known.coordinator, ctx),
	]);
	const threads = new Map<string, Thread>();
	for (const [session, its] of Map.groupBy(rows, (row) => row.session)) {
		const one = here.get(session);
		const at = one ?? (session === "" ? undefined : await placed(session as SessionId, ctx));
		if (at === undefined) continue;
		const resolved = one !== undefined && notes.get(one.session)?.resolved === true;
		const [busy, touchedAt] = one === undefined ? [false, NO_TIME] : [isBusy(one), one.touchedAt];
		const place = "parent" in at ? at.parent : own!.place;
		const state = { resolved, busy, touchedAt, merged: isDone(pulls.get(session), touchedAt) };
		const thread = { here: one !== undefined, private: at.private, place, paused, ...state };
		for (const { id } of its) threads.set(id, thread);
	}
	return threads;
}

/** Whether a thread was done with once its pull requests were merged, and nothing was said in it since. */
function isDone(pulls: readonly StoredPull[] = [], touchedAt: EpochMs): boolean {
	const settledAt = Math.max(NO_TIME, ...pulls.map((pull) => pull.settledAt));
	return settledAt !== NO_TIME && touchedAt <= settledAt && pulls.every(({ state }) => isOver(state));
}

/** What is set about `coordinator`'s threads' pull requests. */
async function pullSettingsOf(coordinator: CoordinatorId, ctx: Root) {
	const { settings } = await ctx.get(PullStore, {});
	return (await settings.one.page({ coordinator }, 1, ctx)).items[0] ?? NO_PULLS_SET;
}

/** What a thread on `branch` reads of its pull request; nothing where that is not at GitHub, or git can't say now. */
async function pullNews(
	at: MachineHost,
	root: string,
	{
		branch,
		base,
		coordinator,
	}: { readonly branch: string; readonly base: string; readonly coordinator: CoordinatorId },
	ctx: Root,
): Promise<string> {
	const git = gitOn(at, ctx);
	try {
		const remote = (await pushedAs(git, root, [branch]))[0]!.remote || (await remoteOf(git, root, ""));
		if (remote === undefined || (await repositoryOfRemote(at, root, remote, ctx)) === undefined) return "";
		return pullText({
			drafts: (await pullSettingsOf(coordinator, ctx)).drafts,
			base: await atRemote(git, root, base),
			remote,
		});
	} catch {
		// Its folder is there: it works without.
		ctx.abortSignal?.throwIfAborted();
		return "";
	}
}

/**
 * Has the pull requests of thread `session` asked about now, `opened` when people just opened that again (see
 * `PullStore.ask`); `false` for one without a branch of its own.
 */
export async function askSoon(session: SessionId, ctx: Root, opened = false): Promise<boolean> {
	const folders = await allFoldersOf(await ctx.get(WorkStore, {}), session, ctx);
	for (const folder of folders) await askOf(folder, ctx, opened);
	return folders.length > 0;
}

/** Has the pull request of one folder asked about now (see `askSoon`). */
export async function askOf({ id, coordinator, session }: StoredFolder, ctx: Root, opened = false): Promise<void> {
	// Cast: one that has a thread by now.
	const row = { id, coordinator, session: session as SessionId, at: epochNow(), opened };
	await (await ctx.get(PullStore, {})).ask(row, ctx);
}

/** The repository at GitHub that `remote` is (see `addressesOf`); none where that is elsewhere, or nowhere. */
export async function repositoryOfRemote(at: MachineHost, root: string, remote: string, ctx: Root) {
	for (const url of await addressesOf(gitOn(at, ctx), root, remote)) {
		const found = repositoryAt(url);
		if (found === undefined) continue;
		const host = await hostOf(at, found, ctx);
		if (isGitHub(host)) return { ...found, host };
	}
	return undefined;
}

/** The server a repository is at: people give one other names in ssh's settings. */
export async function hostOf(at: MachineHost, { host, ssh }: Repository, ctx: Root): Promise<string> {
	if (!ssh) return host;
	if (host.toLowerCase() === "github.com") return "github.com";
	const ran = await ranOn(at, ["ssh", "-G", host], { cwd: at.home, timeout: ASK_SECONDS, env: {} }, SAID_MAX, ctx);
	if (ran.code === -1) throw new Error(`ssh: ${ran.err}`);
	return (ran.code === 0 ? hostIn(ran.out) : undefined) ?? host.toLowerCase();
}

/** The Coordinator's row; none once it was deleted, which its folders outlive. */
async function coordinatorRow({ store, coordinator }: Known, ctx: Root) {
	return (await store.coordinators.one.page({ coordinator }, 1, ctx)).items[0];
}

/** Notes where a thread was moved, its folder with it: in another coordinated workspace that Coordinator's from now on. */
async function followed({ store }: Known, work: Store, row: StoredFolder, place: WorkspaceId, ctx: Root) {
	const { items } = await store.coordinators.all.page({}, 1_000, ctx);
	const next = items.find((one) => one.place === place);
	const { coordinator } = next ?? row;
	await work.change({ id: row.id, place, coordinator }, ctx);
	// Its pull request is that one's to show, too.
	if (next !== undefined) await askOf({ ...row, coordinator }, ctx);
}

/** Notes that the thread of folder `row` was brought back; it goes on in what was kept. */
async function isBack(work: Store, row: StoredFolder, resolved: boolean, ctx: Root): Promise<void> {
	const { id, state } = row;
	const to = state === "kept" && !resolved ? "ready" : state;
	// It was seldom asked about while it was away.
	await askOf(row, ctx, true);
	await work.move({ id, from: state, to, archived: false }, ctx);
}

/** Does `act` about folder `row`; `true` where its thread asked for it meanwhile. */
async function seeTo(host: ServerHost, seeing: Seeing, row: StoredFolder, act: Act, ctx: Root): Promise<boolean> {
	const { id, coordinator } = row;
	try {
		return await host.root(async (root) => {
			const work = await root.get(WorkStore, {});
			const { turns, keep, bell } = seeing;
			const known = { store: await root.get(CoordinatorStore, {}), work, coordinator, turns, keep, bell };
			await act(known, seeing, row, root);
			return (await folderRow(work, id, root))?.state === "preparing";
		}, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted !== true) reportError("coordinator: a thread's folder", error, ctx);
		return false;
	}
}

/**
 * Makes a thread's folder ready, with those beside it, and tells the thread what waits for it; why it can't is told the
 * coordinator.
 */
const prepare: Act = async (known, seeing, { id, state }, ctx) => {
	const { work } = known;
	// Its folder is there: only what it is to hear was held up.
	if (state === "ready" && !(await work.move({ id, from: state, to: "preparing" }, ctx))) return;
	// Read anew: the list it was on may be from before it was last seen to.
	const row = await folderRow(work, id, ctx);
	if (row?.state !== "preparing") return;
	try {
		const made = await Promise.allSettled([madeReady(known, seeing, row, ctx), besideReady(known, seeing, row, ctx)]);
		for (const one of made) if (one.status === "rejected") throw one.reason;
		await handedOver(known, seeing, id, ctx);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		await failed(known, seeing, row, error instanceof Error ? error.message : String(error), ctx);
	}
};

/**
 * Makes the folders beside `first` ready, in the thread's other repositories. What goes wrong in one of them is thrown
 * while the thread knows nothing of its work yet; later it goes on without that one, and is told.
 */
async function besideReady(known: Known & Working, seeing: Seeing, first: StoredFolder, ctx: Root): Promise<void> {
	const { work } = known;
	const all = await allFoldersOf(work, first.session as SessionId, ctx);
	const made = all.map(async (row) => {
		const { id, beside, state, why: before, folder } = row;
		if (beside !== first.id) return;
		// What it was told, or is to be told, of one that couldn't be made is over.
		const wasGone = state === "failed";
		const news = wasGone ? "" : row.news;
		if (state !== "preparing") await work.move({ id, from: state, to: "preparing", why: "", news }, ctx);
		try {
			await madeReady(known, seeing, { ...row, news }, ctx);
			const now = (await folderRow(work, id, ctx))?.news ?? "";
			const again = wasGone && !now.includes(folder) ? { news: besideAgainText(calledIn(row), folder) + now } : {};
			await work.move({ id, from: "preparing", to: "ready", ...again }, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			const why = error instanceof Error ? error.message : String(error);
			const isFirst = first.sent === 0;
			// It is told once of what stays in the way.
			const news = wasGone && why === before ? row.news : besideNoneText(calledIn(row), why);
			const told = isFirst ? {} : { news };
			await work.move({ id, from: "preparing", to: "failed", why, at: epochNow(), ...told }, ctx);
			if (isFirst) throw new Error(`${calledIn(row)}: ${why}`);
		}
	});
	for (const one of await Promise.allSettled(made)) if (one.status === "rejected") throw one.reason;
}

/**
 * Has the thread of a folder that is there hear all that is due, also what comes meanwhile. One that can't hear it now
 * (it was made Private, or is busy) has its folder all the same: that is said once it can.
 */
async function handedOver(known: Known & Working, seeing: Seeing, id: string, ctx: Root): Promise<void> {
	const { work } = known;
	for (;;) {
		const row = await folderRow(work, id, ctx);
		if (row?.state !== "preparing") return;
		const { session, due } = row;
		const texts = toSay(row);
		const news = newsIn(await allFoldersOf(work, session as SessionId, ctx));
		const text = [...texts, news].filter((part) => part !== "").join("\n\n");
		if (due && !(await said(known, seeing, row, text, ctx))) {
			await work.move({ id, from: "preparing", to: "ready" }, ctx);
			return;
		}
		if (await work.said({ id, count: due ? texts.length : 0 }, ctx)) return;
	}
}

/**
 * Adds the folder of `row` where it isn't there, and runs the set-up command unless that had its turn. What the thread
 * is to know of that is kept until it heard it.
 */
async function madeReady(known: Known & Working, seeing: Seeing, row: StoredFolder, ctx: Root): Promise<void> {
	const { work, coordinator, keep } = known;
	const { id, place, machine, root, inside, folder, beside } = row;
	const at = await reached(keep(), place, machine, ctx);
	if (at === undefined) throw new Error("its machine can't be reached now");
	const git = gitOn(at, ctx);
	const settings = await settingsFor(work, row, ctx);
	const sets = settings.setup.trim() !== "";
	const made = !(row.added && (await isFolderOf(git, root, folder)));
	let { news } = row;
	if (made) {
		// What is new matters to a branch about to begin: one there is goes on from its own commits.
		const remotes = (await hasBranch(git, root, row.on))
			? "there"
			: await fetchedOnce(seeing, at, row, settings.base, ctx);
		const stale = remotes === "away";
		const base = row.base || (await baseOf(git, root, settings.base, remotes));
		await emptied(at, folder, inside, false, ctx);
		const on = await addFolder(git, { root, folder, base, branch: row.on }, !row.added);
		// One it never heard of is its first.
		const back = row.base !== "" && news === "";
		const facts = { stale, back, instead: on === row.on ? "" : row.on };
		const place = { folder, root, base, branch: on };
		news = beside === "" ? folderText(place, facts) : besideText(place, calledIn(row), facts);
		news += await pullNews(at, root, { branch: on, base, coordinator }, ctx);
		await work.change({ id, base, added: true, on, prepared: !sets, why: "", news }, ctx);
	}
	const works = appendedPath(folder, inside)!;
	// A branch may lack the place inside the repository its session works in.
	if (inside !== "") await at.env.createDir(works, { recursive: true }, ctx);
	if ((row.prepared && !made) || !sets) return;
	const setup = await setUp(at, settings.setup, row, settings.setupMachine, works, ctx);
	if (settings.setupMachine !== machine) await disowned(known, settings.setupMachine, ctx);
	await work.change({ id, prepared: true, news: news + setupText(setup) }, ctx);
}

/** Gets what is new for the repository of `row`, or waits for the one who does. */
async function fetchedOnce(
	{ fetches, turns }: Seeing,
	at: MachineHost,
	{ machine, root, base }: StoredFolder,
	wanted: string,
	ctx: Root,
): Promise<Fetched> {
	const [ask, git] = [gitOn(at, ctx, ASK_SECONDS), gitOn(at, ctx, FETCH_SECONDS)];
	const branch = base || wanted;
	const remote = await remoteOf(ask, root, branch);
	if (remote === undefined) return "there";
	const key = `${machine} ${root} ${remote} ${branch}`;
	const fetching =
		fetches.get(key) ??
		// One at a time in a repository: two would be in each other's way.
		turns
			.in(`fetch:${machine} ${root}`, () => fetched(ask, git, root, remote, branch))
			.finally(() => fetches.delete(key));
	fetches.set(key, fetching);
	return fetching;
}

/**
 * Removes the empty folders `folder` was planned with, itself with `whole`, so git can put its own there. Only empty
 * ones: a folder with anything in it stays, and what comes next says so.
 */
async function emptied(at: MachineHost, folder: string, inside: string, whole: boolean, ctx: Root): Promise<void> {
	const parts = inside.split("/").filter((part) => part !== "");
	const folders = parts.map((_, last) => appendedPath(folder, parts.slice(0, last + 1).join("/"))!).reverse();
	const rmdir = at.platform === "windows" ? ["cmd", "/c", "rmdir"] : ["rmdir"];
	for (const path of whole ? [...folders, folder] : folders)
		await ranOn(at, [...rmdir, path], { cwd: at.home, timeout: GIT_SECONDS, env: {} }, SETUP_SAID, ctx);
}

/** Where threads work on another machine by now than the set-up command was set for, people see that it runs nowhere. */
async function disowned(known: Known & Working, machine: string, ctx: Root) {
	const found = await workPlace(await ownOf(known, ctx), ctx);
	if (found !== undefined && found.location.machine !== machine)
		await known.work.disown({ coordinator: known.coordinator, machine }, ctx);
}

/** Runs the set-up command in a new folder; not on another machine than its person could use. */
async function setUp(
	at: MachineHost,
	command: string,
	{ machine, root }: StoredFolder,
	setupMachine: string,
	cwd: string,
	ctx: Root,
): Promise<SetUp> {
	if (setupMachine !== machine)
		return { code: -1, out: "It was set for another machine: a person has to save it again in the settings." };
	const env = { PI_MAIN_FOLDER: root };
	const { code, out, err } = await ranOn(at, command, { cwd, timeout: SETUP_SECONDS, env }, SETUP_SAID, ctx);
	return { code, out: `${out}\n${err}`.trim().slice(-SETUP_SAID) };
}

/**
 * Says `text` to the thread of `row` as the coordinator, once also after a stop; `false` where it can't hear it now, or
 * the work was called off.
 */
async function said(known: Known & Working, { send }: Seeing, row: StoredFolder, text: string, ctx: Root) {
	const { store, coordinator } = known;
	const session = row.session as SessionId;
	const hears = async () => mayHear((await threadsOf(known, [row], ctx)).get(row.id));
	if (!(await hears())) return false;
	const control = await ctx.get(SessionControl, { session });
	// Again after that wait.
	if (!(await hears()) || (await folderRow(known.work, row.id, ctx))?.due !== true) return false;
	await store.setThread({ coordinator, session, givenAt: epochNow() }, ctx);
	const saying = toSay(row).length;
	await known.work.change({ id: row.id, saying }, ctx);
	const requestId = `coordinator:work:${row.id}:${row.sent + saying}`;
	await send(await ownOf(known, ctx), control, text, requestId, false, ctx);
	return true;
}

/** A folder couldn't be made ready: what waited keeps waiting, and the coordinator hears why. */
async function failed(known: Known & Working, { deliver }: Seeing, { id }: StoredFolder, why: string, ctx: Root) {
	const { work, store, coordinator } = known;
	const at = epochNow();
	const now = await folderRow(work, id, ctx);
	// Called off, or its Coordinator deleted, meanwhile: nobody waits for it.
	if (now?.due === true && (await coordinatorRow(known, ctx)) !== undefined) {
		const text =
			`Its folder could not be made ready, so it has not heard its task yet: ${why}. ` +
			"Once that is seen to, tell it something: it then hears its task too.";
		const report = { run: at, at, outcome: "failed", text, said: "" } as const;
		const session = now.session as SessionId;
		// Before the state, which is not looked at again: cut off between them, it is tried and told once more.
		await store.record({ coordinator, session, givenAt: NO_TIME, reports: [report] }, ctx);
		await notify(coordinator, { event: "fails", session, key: `folder:${id}:${at}`, text: why }, ctx);
	}
	await work.move({ id, from: "preparing", to: "failed", why, at }, ctx);
	await deliver(known, ctx);
}

/** Takes a folder away once its thread is done with it, or, where that would lose something, keeps it and says why. */
const takenAway: Act = async (known, { away }, row, ctx) => {
	const { work, keep } = known;
	const { id, state, machine, root, folder, inside, base, branch, on } = row;
	const at = await reached(keep(), row.place, machine, ctx, true);
	if (at === undefined) {
		away.set(machine, epochNow() + RETRY_MS);
		return;
	}
	const git = gitOn(at, ctx);
	const place = { root, folder, base, branch };
	/** Why it is kept, by `look`; nothing where it isn't there, also with the repository gone. */
	const held = async (look: typeof heldIn) => {
		const why = await look(git, place).catch((error: Error) => error.message);
		return why === undefined || (await isMissing(at, row, ctx)) ? undefined : why;
	};
	const thread = async () => (await threadsOf(known, [row], ctx)).get(id);
	const archived = (await thread()) === undefined;
	const deleted = archived && (await isGone(row, ctx));
	// Brought back, it begins nothing by itself.
	const since = { archived, deleted, ...(archived ? { due: false } : {}) };
	if (state === "kept") {
		const why = await held(heldIn);
		if (why !== undefined) {
			await work.change({ id, ...since, why, at: epochNow() }, ctx);
			return;
		}
	}
	if (!(await work.move({ id, from: state, to: "removing", ...since }, ctx))) return;
	// Its thread may have gone on while the machine was reached: from now on that waits for the folder.
	if (!isDue(row, await thread(), epochNow())) {
		await work.move({ id, from: "removing", to: state }, ctx);
		return;
	}
	// The branch its thread went on to, for when it comes back; not that of a repository around one never made.
	const own = await isFolderOf(git, root, folder).catch(() => false);
	const last = own ? await branchAt(git, root, folder) : "";
	const why = await held(removeFolder);
	if (why !== undefined) {
		await work.move({ id, from: "removing", to: "kept", why, at: epochNow() }, ctx);
		return;
	}
	// One git never had: the empty folders it was planned with.
	await emptied(at, folder, inside, true, ctx);
	if ((await at.env.fileInfo(folder, ctx)).ok) {
		const why = "its repository no longer knows it, but there are files in it";
		await work.move({ id, from: "removing", to: "kept", why, at: epochNow() }, ctx);
		return;
	}
	if (deleted) await work.drop({ id }, ctx);
	else {
		await work.change({ id, added: false, on: last || on }, ctx);
		await work.move({ id, from: "removing", to: "gone" }, ctx);
	}
};

/** Whether a folder's session was deleted for good, or never made: nobody brings it back. */
async function isGone({ session }: StoredFolder, ctx: Root): Promise<boolean> {
	if (session === "") return true;
	const things = await ctx.get(Things, {});
	return (await things.archivedOf({ workspaces: [session as SessionId] }, ctx)).length === 0;
}
