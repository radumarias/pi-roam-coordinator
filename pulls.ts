// Threads' pull requests on the server. One loop (`servePulls`) asks GitHub about the branch of each thread that is due:
// right after its run ended, often while checks run, now and then while people are waited for. It asks with `gh`, on the
// machine the thread works on, as the person signed in there. Once one is merged, its thread is resolved, and its folder
// may go at once (`isDue`). Without `gh`, or signed out, threads work as before and the settings say so.

import {
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	epochPlus,
	type FacetHost,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, type MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import type { Bell } from "./bell.ts";
import { branchAt } from "./git.ts";
import { askFor, isOver, nextAsk, type Pull, pullsIn, type Repository } from "./github.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { PullStore, type StoredPull } from "./pull-store.ts";
import { scoped } from "./scope.ts";
import { type Known, ownOf, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { marked } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { RETRY_MS } from "./work.ts";
import { type StoredFolder, WorkStore } from "./work-store.ts";
import {
	folderOf,
	folderRow,
	gitOn,
	pullSettingsOf,
	ranOn,
	reached,
	repositoryOfBranch,
	threadsOf,
	type Working,
} from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How often the loop looks at what is due without being woken, and how many it takes at once. */
const LOOP_MS = 10_000;
const DUE_MAX = 200;

/** How many threads are asked about at once, and how many branches in one question. */
const AT_ONCE = 10;

/** How long `gh` may take, in seconds, and the most kept of what it says. */
const GH_SECONDS = 60;
const GH_SAID = 1_000_000;

/** How long a thread that isn't shown idle yet is waited for: its run's end is known a moment before. */
const SETTLE_MS = 5_000;

/** What the loop needs of the plugin: its own bell (`pulls`), and those of the folders and the queue. */
type Given = { readonly turns: Turns; readonly bell: Bell; readonly next: Bell; readonly pulls: Bell };

/** Has the pull request of thread `session` asked about now; `false` for one without a branch of its own. */
export async function askSoon({ coordinator }: Known, session: SessionId, root: Root): Promise<boolean> {
	const folder = await folderOf(await root.get(WorkStore, {}), session, root);
	if (folder === undefined) return false;
	await (await root.get(PullStore, {})).ask({ id: folder.id, coordinator, session, at: epochNow() }, root);
	return true;
}

/** Asks about threads' pull requests for as long as the plugin runs (see the file's head). */
export function servePulls(host: FacetHost<PiRoamPrincipal>, given: Given): void {
	contribute(host, coordinatorPlugin.id("pull-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			// Beside each other: one that answers slowly holds up its own Coordinator alone. `again`: more was due meanwhile.
			const under = new Map<string, { again: boolean; readonly done: Promise<void> }>();
			const seeing = { ...given, keep: () => connections.value };
			const askedBy = async (coordinator: string, rows: readonly StoredPull[]) => {
				await scoped(runtime.value.host, (root) => askAbout(seeing, rows, root), "asking about pull requests", ctx);
				const again = under.get(coordinator)?.again;
				under.delete(coordinator);
				if (again === true) given.pulls.ring();
			};
			let rung = false;
			try {
				for (;;) {
					try {
						const due = await runtime.value.host.root(dueNow, ctx);
						for (const [coordinator, rows] of Map.groupBy(due, (row) => row.coordinator)) {
							const one = under.get(coordinator);
							if (one === undefined) under.set(coordinator, { again: false, done: askedBy(coordinator, rows) });
							else one.again ||= rung;
						}
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						reportError("coordinator: looking for pull requests", error, ctx);
					}
					rung = await given.pulls.wait(LOOP_MS, ctx);
				}
			} finally {
				await Promise.allSettled([...under.values()].map(({ done }) => done));
			}
		});
		return {};
	});
}

/** The pull requests to ask about now. */
async function dueNow(root: Root): Promise<readonly StoredPull[]> {
	const { pulls } = await root.get(PullStore, {});
	const { items } = await pulls.due.page({}, DUE_MAX, root);
	return items.filter(({ next }) => next <= epochNow());
}

type Seeing = Given & { readonly keep: () => MachineKeep };

type Asking = Known & Pick<Working, "work"> & { readonly pulls: Reference<typeof PullStore> };

type Thread = NonNullable<Awaited<ReturnType<typeof threadsOf>> extends ReadonlyMap<string, infer T> ? T : never>;

/** A thread to ask about: its row, the branch it began on, and its branches that are at GitHub, that one first. */
type Asked = {
	readonly row: StoredPull;
	readonly thread: Thread;
	readonly own: string;
	readonly branches: readonly { readonly name: string; readonly from: Source }[];
};

/** A repository as machine `at` reaches it; one of each while a Coordinator's threads are asked about. */
type Source = { readonly at: MachineHost; readonly repository: Repository };

/** Asks about the pull requests of one Coordinator's threads: some threads at once, in a question for each repository. */
async function askAbout(seeing: Seeing, rows: readonly StoredPull[], root: Root): Promise<void> {
	const known: Asking = {
		store: await root.get(CoordinatorStore, {}),
		work: await root.get(WorkStore, {}),
		pulls: await root.get(PullStore, {}),
		coordinator: rows[0]!.coordinator,
		turns: seeing.turns,
	};
	const folders = new Map<string, StoredFolder>();
	for (const row of rows) {
		const folder = await folderRow(known.work, row.id, root);
		if (folder === undefined) await known.pulls.drop({ id: row.id }, root);
		// Its thread was moved to another coordinated workspace.
		else if (folder.coordinator !== known.coordinator) {
			const { id, session } = row;
			await known.pulls.ask({ id, coordinator: folder.coordinator, session, at: epochNow() }, root);
		} else folders.set(row.id, folder);
	}
	const threads = await threadsOf(known, [...folders.values()], root);
	const sources = new Map<string, Source>();
	const merged: Landing[] = [];
	const troubles = new Set<string>();
	const heard = new Set<Repository>();
	const mine = rows.filter(({ id }) => folders.has(id));
	for (let from = 0; from < mine.length; from += AT_ONCE) {
		const asked = await Promise.all(
			mine.slice(from, from + AT_ONCE).map((row) => {
				const [folder, thread] = [folders.get(row.id)!, threads.get(row.id)];
				return askedOf(seeing, known, { row, folder, thread, sources }, root);
			}),
		);
		const all = asked.filter((one) => one !== undefined);
		const answers = new Map<Source, ReadonlyMap<string, Pull | null>>();
		for (const [source, some] of Map.groupBy(
			all.flatMap(({ branches }) => branches),
			({ from }) => from,
		))
			try {
				answers.set(source, await pullsAt(source, new Set(some.map(({ name }) => name)), root));
				heard.add(source.repository);
			} catch (error) {
				root.abortSignal?.throwIfAborted();
				troubles.add((error as Error).message);
			}
		for (const one of all) merged.push(...(await keptOf(known, one, answers, root)));
	}
	const { coordinator } = known;
	const now = (await pullSettingsOf(coordinator, root)).trouble;
	const isPast = now !== "" && [...heard].some((repository) => isOver(now, repository));
	const trouble = [...troubles][0] ?? (isPast ? "" : now);
	if (trouble !== now) await known.pulls.set({ coordinator, trouble }, root);
	await Promise.all(merged.map((one) => landed(seeing, known, one, root)));
}

/** Plans to ask about `row` in a while: nothing could be heard now. */
const later = ({ pulls }: Asking, { id, next: asked }: StoredPull, root: Root) =>
	pulls.later({ id, asked, next: epochPlus(epochNow(), RETRY_MS) }, root);

/** What to ask about one thread; nothing where that can't be done now. */
async function askedOf(
	seeing: Seeing,
	known: Asking,
	{
		row,
		folder,
		thread,
		sources,
	}: {
		readonly row: StoredPull;
		readonly folder: StoredFolder;
		readonly thread: Thread | undefined;
		readonly sources: Map<string, Source>;
	},
	root: Root,
): Promise<Asked | undefined> {
	if (thread === undefined) {
		// Archived: asked about again once it is back.
		await known.pulls.later({ id: row.id, asked: row.next, next: NO_TIME }, root);
		return undefined;
	}
	try {
		const at = await reached(seeing.keep(), folder.place, folder.machine, root);
		if (at === undefined) throw new Error("out of reach");
		const now = await branchAt(gitOn(at, root), folder.root, folder.folder);
		// `origin/main`, or a branch only here.
		const base = [folder.base, folder.base.slice(folder.base.indexOf("/") + 1)];
		// The one it began on, the one its folder had last, the one a pull request was found of, the one it is on.
		const names = new Set(
			[folder.branch, folder.on, row.head, now].filter((name) => name !== "" && !base.includes(name)),
		);
		const branches = await Promise.all(
			[...names].map(async (name) => {
				const repository = await repositoryOfBranch(at, folder.root, name, root);
				if (repository === undefined) return [];
				const key = [folder.machine, folder.place, repository.host, repository.owner, repository.name].join(" ");
				const from = sources.get(key) ?? { at, repository };
				sources.set(key, from);
				return [{ name, from }];
			}),
		);
		return { row, thread, own: folder.branch, branches: branches.flat() };
	} catch {
		root.abortSignal?.throwIfAborted();
		await later(known, row, root);
		return undefined;
	}
}

/** The pull requests of `branches`, by branch. Throws what is in the way, for the settings. */
async function pullsAt({ at, repository }: Source, branches: ReadonlySet<string>, root: Root) {
	const found = new Map<string, Pull | null>();
	const names = [...branches];
	for (let from = 0; from < names.length; from += AT_ONCE) {
		const some = names.slice(from, from + AT_ONCE);
		const options = { cwd: at.home, timeout: GH_SECONDS, env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } };
		const ran = await ranOn(at, askFor(repository, some), options, GH_SAID, root);
		for (const [index, pull] of pullsIn(ran, repository, some.length).entries()) found.set(some[index]!, pull);
	}
	return found;
}

/** A thread whose pull request `number` was merged, to be asked about again at `next` until that is seen to. */
type Landing = { readonly row: StoredPull; readonly number: number; readonly next: EpochMs };

/** Keeps what was heard of one thread; gives it where its pull request was merged and that is news. */
async function keptOf(
	known: Asking,
	{ row, thread, own, branches }: Asked,
	answers: ReadonlyMap<Source, ReadonlyMap<string, Pull | null>>,
	root: Root,
): Promise<readonly Landing[]> {
	if (branches.some(({ from }) => !answers.has(from))) {
		await later(known, row, root);
		return [];
	}
	const found = branches.flatMap(({ name, from }) => {
		const pull = answers.get(from)!.get(name);
		return pull ? [{ name, pull }] : [];
	});
	const isOpen = ({ pull }: (typeof found)[number]) => pull.state !== "merged" && pull.state !== "closed";
	// Of another branch than its own, one that was over when first seen is someone else's that it looked at.
	const isOwn = ({ name, pull }: (typeof found)[number]) => name === own || pull.number === row.number;
	const one = found.find(isOpen) ?? found.find(isOwn);
	const pull = one?.pull ?? null;
	const { id, next: asked } = row;
	// Elsewhere than at GitHub there is nothing to ask. One merged is seen to once its thread is done, which asks, too.
	const next =
		branches.length === 0
			? NO_TIME
			: pull?.state === "merged"
				? epochPlus(epochNow(), RETRY_MS)
				: nextAsk(pull?.state, thread.touchedAt, epochNow(), thread.resolved);
	const isNews = await known.pulls.answered({ id, asked, pull, head: one?.name ?? "", next }, root);
	return isNews && pull !== null ? [{ row, number: pull.number, next }] : [];
}

/** Resolves a thread whose pull request was merged, once it rests: at work, it may have more to come. */
async function landed(seeing: Seeing, known: Asking, { row, number, next }: Landing, root: Root): Promise<void> {
	const { id, session } = row;
	for (const until = epochNow() + SETTLE_MS; ; await sleep(SETTLE_MS / 10, root)) {
		const folder = await folderRow(known.work, id, root);
		const thread = folder && (await threadsOf(known, [folder], root)).get(id);
		// Archived or elsewhere, it is seen to when it is back.
		if (thread?.here !== true) return;
		const own = await ownOf(known, root);
		// Also with work that waits for its folder, or was just sent.
		if (!(await standing(known, own, root)).working.has(session)) {
			if (!thread.resolved) await marked(known, own, { thread: session, resolved: true }, root);
			await known.pulls.settle({ id, number, asked: next }, root);
			seeing.bell.ring();
			seeing.next.ring();
			return;
		}
		if (epochNow() >= until) return;
	}
}
