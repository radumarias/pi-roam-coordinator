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
	epochNow,
	type FacetHost,
	forbidden,
	type Host,
	invalid,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
	sleep,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineHost,
	type MachineKeep,
	machineAnswer,
	placedLocation,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { type LocationChoiceInput, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { Bell } from "./bell.ts";
import type { CoordinatorId, ThreadFolder, WorkSettings } from "./contract.ts";
import { addFolder, baseOf, fetched, isFolderOf, type Ran, type Run, removeFolder, repositoryOf } from "./git.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { isBusy, type Known, type Own, ownOf, placed, rowsOf, sessionsAt } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";
import { branchFor, FIRST_WORK, folderText, isDue, isRefText, type SetUp, slugOf } from "./work.ts";
import { type StoredFolder, WorkStore } from "./work-store.ts";

/** What reaching the machines and waking the loop needs. */
export type Working = { readonly keep: () => MachineKeep; readonly bell: Bell };

type Root = Ctx<PiRoamPrincipal>;
type Store = Reference<typeof WorkStore>;

/** How long git may take, and how long it may wait for the remote, in seconds. */
const GIT_SECONDS = 300;
const FETCH_SECONDS = 60;

/** How long the set-up command may take, in seconds, and how much of the end of what it says is kept. */
const SETUP_SECONDS = 1_800;
const SETUP_SAID = 2_000;

/** The most kept of what git says. */
const SAID_MAX = 1_000_000;

/** Runs `command` on a machine; -1 where it didn't start or took too long. `last`: only so much of the end is kept. */
async function ranOn(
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
	return result.ok ? { code: result.value.exitCode, out, err } : { code: -1, out, err: err || result.error.message };
}

/** Git on machine `at`: it never asks for a password, as nobody would see it. */
function gitOn(at: MachineHost, ctx: Root, timeout = GIT_SECONDS): Run {
	const env = { GIT_TERMINAL_PROMPT: "0", SSH_ASKPASS_REQUIRE: "never", LC_ALL: "C" };
	return (argv, cwd) => ranOn(at, argv, { cwd, timeout, env }, SAID_MAX, ctx);
}

/** A machine as the server reaches it from `place`, or from Pi once that is archived or gone; none where it can't. */
async function reached(
	keep: MachineKeep,
	place: WorkspaceId,
	machine: StoredFolder["machine"],
	ctx: Root,
): Promise<MachineHost | undefined> {
	const things = await ctx.get(Things, {});
	for (const from of [place, await things.pi({}, ctx)])
		try {
			const at = await reachMachine(things, keep, from, machine, ctx);
			if (at !== undefined) return at;
		} catch {
			ctx.abortSignal?.throwIfAborted();
		}
	return undefined;
}

/** How `coordinator`'s threads work on code, and where the set-up command may run. */
async function settingsOf(store: Store, coordinator: CoordinatorId, ctx: Root) {
	return (await store.settings.one.page({ coordinator }, 1, ctx)).items[0] ?? { ...FIRST_WORK, setupMachine: "" };
}

/** The folder of thread `session`, where it has one. */
export async function folderOf(store: Store, session: SessionId, ctx: Root): Promise<StoredFolder | undefined> {
	return (await store.folders.ofSession.page({ session }, 1, ctx)).items[0];
}

/** Changes how threads work on code: a person's to do, who may use the machine the set-up command runs on. */
export async function setWork(
	{ coordinator, work, caller }: Pick<Known, "coordinator" | "work"> & { readonly caller: Caller },
	own: Own,
	changes: { readonly base?: string; readonly prefix?: string; readonly setup?: string },
	ctx: Root,
): Promise<null> {
	if (caller.kind !== "person") throw forbidden("coordinator: a person sets how threads work on code");
	const { base, prefix, setup } = changes;
	if (base !== undefined && base !== "" && !isRefText(base))
		throw invalid("args", `coordinator: "${base}" is no name for a branch`);
	// What follows it makes it a whole name.
	if (prefix !== undefined && prefix !== "" && !isRefText(`${prefix}x`))
		throw invalid("args", `coordinator: "${prefix}" is no beginning of a branch's name`);
	if (setup === undefined || setup.trim() === "") return work.set({ coordinator, ...changes }, ctx);
	const { location } = await nearestDefaults(own.place, ctx);
	if (location?.kind !== "folder")
		throw invalid("args", "coordinator: threads here work in no folder, so there is none to set up");
	const { machine } = location.location;
	checkMachine(machine, caller, await machineAnswer(await ctx.get(Things, {}), own.place, machine, caller, ctx));
	return work.set({ coordinator, ...changes, setupMachine: machine }, ctx);
}

/** The folder in a person's home that threads' folders go in. */
const FOLDERS = ".pi-coordinator";

/** A thread's branch and folder to be: its row, and where its session works. */
export type Planned = { readonly id: string; readonly branch: string; readonly location: LocationChoiceInput };

/**
 * A branch and an empty folder for a new thread named `title`; none where the workspace's folder is no git repository.
 * Its session is made next, and recorded by `work.change`: until then the row alone knows of the folder.
 */
export async function planned(
	known: Known & Working,
	own: Own,
	title: string,
	ctx: Root,
): Promise<Planned | undefined> {
	const { coordinator, work, keep } = known;
	const { location } = await nearestDefaults(own.place, ctx);
	if (location?.kind !== "folder") return undefined;
	const { machine, folder: people } = location.location;
	const at = await reached(keep(), own.place, machine, ctx);
	if (at === undefined) return undefined;
	const repository = await repositoryOf(gitOn(at, ctx), people);
	if (repository === undefined) return undefined;
	const { root, inside } = repository;
	const { prefix } = await settingsOf(work, coordinator, ctx);
	const id = crypto.randomUUID().slice(0, 8);
	const branch = branchFor(prefix, title, id);
	const name = slugOf(root.split(/[\\/]/).at(-1) ?? "");
	const folder = appendedPath(at.home, `${FOLDERS}/${name}/${branchFor("", title, id)}`)!;
	const works = inside === "" ? folder : appendedPath(folder, inside)!;
	const made = await at.env.createDir(works, { recursive: true }, ctx);
	if (!made.ok) throw invalid("args", `coordinator: no folder for the thread could be made: ${made.error.message}`);
	// As the machine spells it, which is how git lists it.
	const real = await placedLocation(own.place, { machine, folder }, ctx);
	const row = { id, coordinator, place: own.place, session: "", name: title, machine, root, inside, branch, base: "" };
	const fresh = {
		state: "making",
		why: "",
		prepared: false,
		archived: false,
		texts: [] as string[],
		sent: 0,
	} as const;
	await work.add({ ...row, ...fresh, folder: real.folder, at: epochNow() }, ctx);
	return { id, branch, location: { kind: "folder", location: { machine, folder: works } } };
}

/** Whether a thread must wait for its folder before it hears anything: it isn't there, or something waits already. */
export function mustPrepare({ state, texts }: StoredFolder): boolean {
	return texts.length > 0 || !(state === "ready" || state === "kept");
}

/** The folders as `Coordinator.folders` gives them: `visible` says which sessions the caller sees. */
export function shownFolders(rows: readonly StoredFolder[], visible: ReadonlySet<string>): ThreadFolder[] {
	return rows.flatMap(({ session, name, branch, base, folder, state, why, archived }) => {
		const seen = visible.has(session);
		// Neither here for the caller nor away for everyone: made Private.
		if (state === "making" || !(seen || archived)) return [];
		return [{ session: seen ? session : "", name, branch, base, folder, state, why }];
	});
}

/** How threads work on code as `Coordinator.work` gives it. */
export function shownWork(row: WorkSettings | undefined): WorkSettings {
	const { base, prefix, setup } = row ?? FIRST_WORK;
	return { base, prefix, setup };
}

/** How often a thread waiting for its folder looks. */
const LOOK_MS = 250;

/** Waits until thread `session`'s own folder is ready, having it made again where it is gone; refused where it can't be. */
export async function ready({ work, bell }: Known & Working, session: SessionId, ctx: Root): Promise<null> {
	const first = await folderOf(work, session, ctx);
	if (first === undefined || first.state === "ready") return null;
	const { id, state } = first;
	if (state === "kept") return work.change({ id, state: "ready" }, ctx);
	if (state !== "preparing") await work.move({ id, from: state, to: "preparing" }, ctx);
	bell.ring();
	for (;;) {
		const row = await folderOf(work, session, ctx);
		if (row === undefined || row.state === "ready") return null;
		if (row.state === "failed")
			throw invalid("args", `coordinator: this thread has no folder to work in: ${row.why}`);
		await sleep(LOOK_MS, ctx);
	}
}

/** How often the loop looks at the folders without being woken: rows alone, as long as none is due. */
const LOOP_MS = 10_000;

/** What seeing to a folder needs. */
type Seeing = Working & {
	readonly turns: Turns;
	/** Delivers the reports a Coordinator has. */
	readonly deliver: (known: Known, root: Root) => Promise<void>;
};

/** Makes folders ready and takes them away, for as long as the plugin runs (see the file's head). */
export function serveWork(
	host: FacetHost<PiRoamPrincipal>,
	{ turns, bell, deliver }: Pick<Seeing, "turns" | "bell" | "deliver">,
): void {
	contribute(host, coordinatorPlugin.id("work-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			const seeing: Seeing = { keep: () => connections.value, turns, bell, deliver };
			/** The folders seen to now: one thing at a time each, beside each other. */
			const under = new Map<string, Promise<void>>();
			try {
				for (;;) {
					for (const { id } of await standingFolders(runtime.value.host, ctx))
						if (!under.has(id))
							under.set(
								id,
								seeTo(runtime.value.host, seeing, id, ctx).finally(() => under.delete(id)),
							);
					await bell.wait(LOOP_MS, ctx);
				}
			} finally {
				await Promise.allSettled(under.values());
			}
		});
		return {};
	});
}

/** Runs code as the server, each time in a scope of its own. */
type ServerHost = Pick<Host<PiRoamPrincipal>, "root">;

/** The folders there may be something to do about; none where they can't be read now, which the next look makes up. */
async function standingFolders(host: ServerHost, ctx: Root): Promise<readonly StoredFolder[]> {
	try {
		return await host.root(async (root) => {
			const { folders } = await root.get(WorkStore, {});
			const rows: StoredFolder[] = [];
			let after: string | undefined;
			do {
				const page = await folders.standing.page({}, 200, root, after === undefined ? {} : { after });
				rows.push(...page.items);
				after = page.next;
			} while (after !== undefined);
			return rows;
		}, ctx);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		reportError("coordinator: looking at the threads' folders", error, ctx);
		return [];
	}
}

/** Does what there is to do about folder `id`: makes it ready, as long as that is asked for, or takes it away. */
async function seeTo(host: ServerHost, seeing: Seeing, id: string, ctx: Root): Promise<void> {
	try {
		await host.root(async (root) => {
			const work = await root.get(WorkStore, {});
			const store = await root.get(CoordinatorStore, {});
			for (;;) {
				const row = (await work.folders.one.page({ id }, 1, root)).items[0];
				if (row === undefined) return;
				const known: Known = { store, work, coordinator: row.coordinator, turns: seeing.turns };
				if (row.state === "preparing") await prepare(known, seeing, row, root);
				else await tidy(known, seeing, row, root);
				// Asked for meanwhile: it may have rung while this one was seen to.
				if ((await work.folders.one.page({ id }, 1, root)).items[0]?.state !== "preparing") return;
			}
		}, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted !== true) reportError("coordinator: a thread's folder", error, ctx);
	}
}

/** Makes a thread's folder ready and tells the thread what waits for it; why it can't be is told the coordinator. */
async function prepare(known: Known, seeing: Seeing, row: StoredFolder, ctx: Root): Promise<void> {
	let told: Told;
	try {
		told = await madeReady(known, seeing, row, ctx);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		await failed(known, seeing, row, error instanceof Error ? error.message : String(error), ctx);
		return;
	}
	for (;;) {
		const now = (await known.work.folders.one.page({ id: row.id }, 1, ctx)).items[0];
		// Stopped, or gone, meanwhile.
		if (now === undefined || now.state !== "preparing") return;
		const { texts, sent } = now;
		if (texts.length > 0) {
			const at = await placed(row.session as SessionId, ctx);
			if (at === undefined || at.parent !== row.place)
				return failed(known, seeing, now, "it isn't here any more", ctx);
			if (at.private) return failed(known, seeing, now, "someone made it Private", ctx);
			const about =
				sent === 0 || told.made ? [folderText({ ...now, base: told.base }, { ...told, back: sent > 0 })] : [];
			await say(known, now, [...texts, ...about].join("\n\n"), ctx);
			told = { ...told, made: false };
		}
		if (await known.work.said({ id: row.id, count: texts.length }, ctx)) return;
	}
}

/** What making a folder ready came to; `made`: it is new. */
type Told = {
	readonly made: boolean;
	readonly base: string;
	readonly fetch: "fetched" | "failed" | "none";
	readonly setup: SetUp | undefined;
};

/** Adds the folder of `row` where it isn't there, and runs the set-up command unless that had its turn. */
async function madeReady({ work }: Known, { keep }: Seeing, row: StoredFolder, ctx: Root): Promise<Told> {
	const { id, coordinator, place, machine, root, inside, folder } = row;
	const at = await reached(keep(), place, machine, ctx);
	if (at === undefined) throw new Error("its machine can't be reached now");
	const git = gitOn(at, ctx);
	const settings = await settingsOf(work, coordinator, ctx);
	const made = !(await isFolderOf(git, root, folder));
	let { base, prepared } = row;
	let fetch: Told["fetch"] = "none";
	if (made) {
		fetch = await fetched(gitOn(at, ctx, FETCH_SECONDS), root);
		if (base === "") base = await baseOf(git, root, settings.base);
		await emptied(at, folder, inside, false, ctx);
		await addFolder(git, { ...row, base });
		prepared = false;
		await work.change({ id, base, prepared, why: "" }, ctx);
	}
	const works = inside === "" ? folder : appendedPath(folder, inside)!;
	// A branch may lack the place inside the repository its session works in.
	if (inside !== "") await at.env.createDir(works, { recursive: true }, ctx);
	if (prepared || settings.setup.trim() === "") return { made, base, fetch, setup: undefined };
	const setup = await setUp(at, settings, row, works, ctx);
	await work.change({ id, prepared: true }, ctx);
	return { made, base, fetch, setup };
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

/** Runs the set-up command in a new folder; not on another machine than its person could use. */
async function setUp(
	at: MachineHost,
	{ setup, setupMachine }: WorkSettings & { readonly setupMachine: string },
	{ machine, root }: StoredFolder,
	cwd: string,
	ctx: Root,
): Promise<SetUp> {
	if (setupMachine !== machine) return { code: -1, out: "It was set for another machine." };
	const env = { PI_MAIN_FOLDER: root };
	const { code, out, err } = await ranOn(at, setup, { cwd, timeout: SETUP_SECONDS, env }, SETUP_SAID, ctx);
	return { code, out: `${out}\n${err}`.trim().slice(-SETUP_SAID) };
}

/** Sends a thread what waited for its folder, as the coordinator; sent again after a stop, it is taken once. */
async function say(known: Known, { id, session, texts, sent }: StoredFolder, text: string, ctx: Root): Promise<void> {
	const own = await ownOf(known, ctx);
	const thread = session as SessionId;
	const control = await ctx.get(SessionControl, { session: thread });
	await known.store.setThread({ coordinator: known.coordinator, session: thread, givenAt: epochNow() }, ctx);
	const author = { kind: "agent", session: own.session, name: "Coordinator" } as const;
	const requestId = `coordinator:work:${id}:${sent + texts.length}`;
	await control.send({ text, author, requestId, whenBusy: "followUp" }, ctx);
}

/** A folder couldn't be made ready: what waited keeps waiting, and the coordinator hears why. */
async function failed(known: Known, { deliver }: Seeing, row: StoredFolder, why: string, ctx: Root): Promise<void> {
	const { work, store, coordinator } = known;
	await work.change({ id: row.id, state: "failed", why, at: epochNow() }, ctx);
	const session = row.session as SessionId;
	const waits = (await folderOf(work, session, ctx))?.texts.length ?? 0;
	if (waits === 0) return;
	const text =
		`Its folder could not be made ready, so it has not heard its task yet: ${why}. ` +
		"Once that is seen to, tell it something: it then hears its task too.";
	const report = { run: epochNow(), at: epochNow(), outcome: "failed", text, said: "" } as const;
	await store.record({ coordinator, session, givenAt: NO_TIME, reports: [report] }, ctx);
	await deliver(known, ctx);
}

/** How long a folder may be without its session, which is made right after it. */
const MAKING_MS = 300_000;

/** Takes the folder of `row` away once its thread is done with it, or notes that the thread is back. */
async function tidy(known: Known, { keep }: Seeing, row: StoredFolder, ctx: Root): Promise<void> {
	const { work } = known;
	const { id, state, archived, at, place, machine } = row;
	if (state === "making" && at > epochNow() - MAKING_MS) return;
	const thread = await threadNow(known, row, ctx);
	if (thread !== undefined && archived) {
		await work.change({ id, archived: false }, ctx);
		// It goes on in what was kept.
		if (state === "kept" && !thread.resolved) await work.move({ id, from: "kept", to: "ready" }, ctx);
	}
	if (!isDue({ state: state === "making" ? "removing" : state, at }, thread, epochNow())) return;
	const host = await reached(keep(), place, machine, ctx);
	// Tried again at the next look.
	if (host === undefined || !(await work.move({ id, from: state, to: "removing" }, ctx))) return;
	await work.change({ id, archived: thread === undefined }, ctx);
	const removal = await removeFolder(gitOn(host, ctx), row);
	if (removal.kind === "kept") {
		const why = removal.why === "unknown" ? removal.said : removal.why;
		await work.change({ id, why, at: epochNow() }, ctx);
		await work.move({ id, from: "removing", to: "kept" }, ctx);
		return;
	}
	// One git never had: the empty folders it was planned with.
	await emptied(host, row.folder, row.inside, true, ctx);
	if (await isGone(row, ctx)) await work.drop({ id }, ctx);
	else await work.move({ id, from: "removing", to: "gone" }, ctx);
}

/** The thread a folder is for as `isDue` asks; none once it is archived or deleted, or was never made. */
async function threadNow(known: Known, { session: id, place }: StoredFolder, ctx: Root) {
	const session = id as SessionId;
	const at = id === "" ? undefined : await placed(session, ctx);
	if (at === undefined) return undefined;
	const row = (await rowsOf(known, [session], ctx)).get(session);
	const one = { here: at.parent === place, resolved: row?.resolved === true, busy: false, touchedAt: NO_TIME };
	if (!one.here || !one.resolved) return one;
	const live = (await sessionsAt(await ownOf(known, ctx), ctx)).find((thread) => thread.session === session);
	return live === undefined ? { ...one, busy: true } : { ...one, busy: isBusy(live), touchedAt: live.touchedAt };
}

/** Whether a folder's session was deleted for good, or never made: nobody brings it back. */
async function isGone({ session }: StoredFolder, ctx: Root): Promise<boolean> {
	if (session === "") return true;
	const things = await ctx.get(Things, {});
	return (await things.archivedOf({ workspaces: [session as SessionId] }, ctx)).length === 0;
}
