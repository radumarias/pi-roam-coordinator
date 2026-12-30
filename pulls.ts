// Threads' pull requests on the server, one for each repository a thread works in. One loop (`servePulls`) asks GitHub about each branch that is due:
// right after its run ended, often while checks run, now and then while people are waited for. It asks with `gh`, on the
// machine the thread works on, as the person signed in there. Once all of a thread's are merged, it is resolved, and its folders
// may go at once (`isDue`). Without `gh`, or signed out, threads work as before and the settings say so.

import {
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	epochOf,
	epochPlus,
	type FacetHost,
	NO_TIME,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, type MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import type { Bell } from "./bell.ts";
import { isOver, isReady } from "./contract.ts";
import { followsSet, followUp, type Open } from "./following.ts";
import { atRemote, beganAt, branchAt, goesOn, isTaken, pushedAs, type Run, repositoryOf } from "./git.ts";
import { askFor, type Found, type Heard, nextAsk, type Pull, projectKey, pullsIn, type Repository } from "./github.ts";
import { NoticeStore } from "./notice-store.ts";
import { notify } from "./notify.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { PullStore, type StoredPull } from "./pull-store.ts";
import { isNews, QueueStore } from "./queue-store.ts";
import { giving, QUEUE_MAX, type Queueing } from "./room.ts";
import { atMost, Beside, scoped } from "./scope.ts";
import { followsOf, type Known, ownOf, placed, pullsOf, settles, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { marked } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { RETRY_MS } from "./work.ts";
import { type StoredFolder, WorkStore } from "./work-store.ts";
import {
	allFoldersOf,
	askOf,
	ghOn,
	gitOn,
	reached,
	repositoryOfRemote,
	type Thread,
	threadsOf,
	type Working,
} from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How often the loop looks at what is due without being woken, and how many it takes at once. */
const LOOP_MS = 10_000;
const DUE_MAX = 200;

/** How many threads are asked about at once, and how many branches in one question. */
const AT_ONCE = 10;

/** How many pull requests are looked at in detail at once, each with several questions. */
const FOLLOWED_AT_ONCE = 4;

/** How long `gh` may take, in seconds. */
const GH_SECONDS = 60;

/** How often an archived thread is looked at: asked about only once it is back. */
const AWAY_MS = 1_800_000;

/** What the loop needs of the plugin: its own bell (`pulls`), and those of the folders and the queue. */
type Given = { readonly turns: Turns; readonly bell: Bell; readonly next: Bell; readonly pulls: Bell };

/** Asks about threads' pull requests for as long as the plugin runs (see the file's head). */
export function servePulls(host: FacetHost<PiRoamPrincipal>, given: Given): void {
	contribute(host, coordinatorPlugin.id("pull-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			const beside = new Beside(given.pulls);
			const seeing = { ...given, keep: () => connections.value };
			// One that takes long to look at keeps nobody else's from being asked about.
			const following = new Beside(given.pulls);
			const opens = new Map<string, Open>();
			const limited = atMost(FOLLOWED_AT_ONCE);
			/** Sees to `open` once what is under way for it is done: the newest alone. */
			const follow = (open: Open) => {
				const { id } = open;
				opens.set(id, open);
				following.start(id, false, async () => {
					for (let one = opens.get(id); one !== undefined; one = opens.get(id)) {
						const now = one;
						opens.delete(id);
						const { host } = runtime.value;
						const act = (root: Root) => followUp(seeing, now, root);
						await limited(() => scoped(host, act, "seeing to a pull request", ctx));
					}
				});
			};
			let rung = false;
			let isBegun = false;
			try {
				for (;;) {
					const { host } = runtime.value;
					try {
						if (!isBegun) await host.root(followsAll, ctx);
						isBegun = true;
						const due = await host.root(dueNow, ctx);
						for (const [coordinator, rows] of Map.groupBy(due, (row) => row.coordinator))
							beside.start(coordinator, rung, () =>
								scoped(
									host,
									async (root) => (await askAbout(seeing, rows, root)).forEach(follow),
									"asking about pull requests",
									ctx,
								),
							);
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						reportError("coordinator: looking for pull requests", error, ctx);
					}
					rung = await given.pulls.wait(LOOP_MS, ctx);
				}
			} finally {
				// The first may still give the other something.
				await beside.ended();
				await following.ended();
			}
		});
		return {};
	});
}

/** Has it known since when threads see to their pull requests, also of Coordinators made before they did. */
async function followsAll(root: Root): Promise<void> {
	const { coordinators } = await root.get(CoordinatorStore, {});
	const { items } = await coordinators.all.page({}, 1_000, root);
	for (const { coordinator } of items) await followsSet(coordinator, root);
}

/** The pull requests to ask about now. */
async function dueNow(root: Root): Promise<readonly StoredPull[]> {
	const { pulls } = await root.get(PullStore, {});
	const { items } = await pulls.due.page({}, DUE_MAX, root);
	return items.filter(({ next }) => next <= epochNow());
}

type Seeing = Given & { readonly keep: () => MachineKeep };

type Asking = Known &
	Pick<Working, "work"> & {
		readonly pulls: Reference<typeof PullStore>;
	} & Queueing;

/** A repository at GitHub as machine `at` reaches it, by `key`: threads' that have the same one are asked about at once. */
type Source = { readonly key: string; readonly at: MachineHost; readonly repository: Repository };

/** A branch at GitHub a thread may have a pull request of: `branch` here, pushed as `name` to `remote`. */
type Head = { readonly branch: string; readonly name: string; readonly remote: string; readonly from: Source };

/** A pull request that was found of a branch. */
type Of = Head & { readonly pull: Found };

/** A thread to ask about, with its own branches at GitHub, not someone else's it looks at. */
type Asked = {
	readonly row: StoredPull;
	readonly thread: Thread;
	readonly heads: readonly Head[];
	/** When its work began, in seconds: what was opened before is none of it. */
	readonly since: number;
	/** Whether it has commits beyond a pull request. */
	readonly goesOn: (of: Of) => Promise<boolean>;
};

/**
 * Asks about the pull requests of one Coordinator's threads, in as few questions as there are repositories; ends with
 * the open ones where something happened its thread may have to see to.
 */
async function askAbout(seeing: Seeing, rows: readonly StoredPull[], root: Root): Promise<readonly Open[]> {
	const known: Asking = {
		store: await root.get(CoordinatorStore, {}),
		work: await root.get(WorkStore, {}),
		pulls: await root.get(PullStore, {}),
		queue: await root.get(QueueStore, {}),
		next: seeing.next,
		coordinator: rows[0]!.coordinator,
		turns: seeing.turns,
	};
	const ids = rows.map(({ id }) => id);
	const { items } = await known.work.folders.named.page({ ids }, ids.length, root);
	const kept = new Map(items.map((folder) => [folder.id, folder]));
	const folders = new Map<string, StoredFolder>();
	for (const row of rows) {
		const folder = kept.get(row.id);
		if (folder === undefined) await known.pulls.drop({ id: row.id }, root);
		// Its thread was moved to another coordinated workspace.
		else if (folder.coordinator !== known.coordinator) await askOf(folder, root);
		else folders.set(row.id, folder);
	}
	const threads = await threadsOf(known, [...folders.values()], root);
	const mine = rows.filter(({ id }) => folders.has(id));
	const sources = new Map<string, Promise<Source | undefined>>();
	const asked: Asked[] = [];
	for (let from = 0; from < mine.length; from += AT_ONCE) {
		const some = mine.slice(from, from + AT_ONCE).map((row) => {
			const subject = { row, folder: folders.get(row.id)!, thread: threads.get(row.id) };
			return askedOf(seeing, known, subject, sources, root);
		});
		asked.push(...(await Promise.all(some)).filter((one) => one !== undefined));
	}
	const heads = Map.groupBy(
		asked.flatMap((one) => one.heads),
		({ from }) => from.key,
	);
	const heard = new Map(
		await Promise.all(
			[...heads].map(async ([key, some]) => {
				const names = [...new Set(some.map(({ name }) => name))];
				return [key, await heardOf(some[0]!.from, names, root)] as const;
			}),
		),
	);
	const found = (await Promise.all(asked.map((one) => keptOf(known, one, heard, root)))).flat();
	await Promise.all(found.filter((one) => one.isMerged).map((one) => landed(seeing, known, one, root)));
	return newsOf(known, found, folders, root);
}

/** The open pull requests of `found` that don't stand as when their threads heard of them last. */
async function newsOf(
	{ coordinator }: Asking,
	found: readonly Landing[],
	folders: ReadonlyMap<string, StoredFolder>,
	root: Root,
): Promise<readonly Open[]> {
	const open = found.filter(
		({ of, thread }) => !isOver(of.pull.state) && thread.here && !thread.private && !thread.resolved,
	);
	if (open.length === 0 || !(await followsSet(coordinator, root)).follows) return [];
	const told = await followsOf(
		open.map(({ row }) => row.session),
		root,
	);
	return open.flatMap(({ row: { id, session }, of: { pull, from } }) => {
		const { url, number, stands } = pull;
		const before = told.get(session)?.find((one) => one.id === id);
		// Which checks failed isn't told here: others may, as many as before.
		const isSame = before?.looked === stands && before.told.broken.length === 0;
		if (isSame && before.coordinator === coordinator && before.url === url) return [];
		const { place, machine } = folders.get(id)!;
		return [{ id, coordinator, session, place, machine, host: from.repository.host, url, number, stands }];
	});
}

/** Plans to ask about `row` again in `ms`, nothing being heard now, for `trouble` where someone has to see to that. */
function later({ pulls }: Asking, { id, next: asked }: StoredPull, ms: number, trouble: string, root: Root) {
	return pulls.later({ id, asked, next: epochPlus(epochNow(), ms), trouble }, root);
}

/** What to ask about one thread; nothing where that can't be done now. */
async function askedOf(
	seeing: Seeing,
	known: Asking,
	subject: { readonly row: StoredPull; readonly folder: StoredFolder; readonly thread: Thread | undefined },
	sources: Map<string, Promise<Source | undefined>>,
	root: Root,
): Promise<Asked | undefined> {
	const { row, folder, thread } = subject;
	// Archived: someone may bring it back.
	if (thread === undefined) {
		await later(known, row, AWAY_MS, "", root);
		return undefined;
	}
	try {
		const at = await reached(seeing.keep(), folder.place, folder.machine, root);
		if (at === undefined) throw new Error("out of reach");
		const git = gitOn(at, root);
		const { now, names, since, isOwn } = await branchesOf(git, folder);
		// A branch only here, or a remote's.
		const base = [folder.base, await atRemote(git, folder.root, folder.base)];
		const heads = (await pushedAs(git, folder.root, names)).flatMap(({ name, remote, heads }) =>
			heads.filter((head) => !base.includes(head)).map((head) => ({ branch: name, remote, head })),
		);
		// The one a pull request was found of, where it was: here the branch may be gone since, as after a merge.
		if (row.head !== "") heads.push({ branch: row.head, remote: row.remote, head: row.head });
		const found = await Promise.all(
			heads.map(async ({ branch, remote, head }): Promise<Head[]> => {
				const key = [folder.machine, folder.place, folder.root, remote].join("\n");
				if (!sources.has(key)) sources.set(key, sourceOf(at, folder, remote, root));
				const from = await sources.get(key);
				if (from === undefined) return [];
				const isIts = head === row.head || (await isOwn(branch, remote, head));
				return isIts ? [{ branch, name: head, remote, from }] : [];
			}),
		);
		const beyond = async ({ branch, name: head, remote, pull: { commit } }: Of) => {
			const goes = (name: string) => goesOn(git, folder.root, name, { commit, remote, head, base: folder.base });
			if (await goes(branch)) return true;
			// It may have gone on to another branch, or look at someone else's.
			const on = now || folder.on;
			return on !== branch && (await isOwn(on, "", on)) && (await goes(on));
		};
		return { row, thread, heads: found.flat(), since, goesOn: beyond };
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		reportError("coordinator: looking at a thread's branch", error, root);
		await later(known, row, RETRY_MS, "", root);
		return undefined;
	}
}

/**
 * The branches of a thread's folder: the one it is on `now` (`""`: none), the `names` of that, the one it began on and the
 * one it had last, `since` when it works there, and which of them, as pushed, is its own (`isOwn`).
 */
async function branchesOf(git: Run, { root, folder, branch, on }: StoredFolder) {
	const now = await branchAt(git, root, folder);
	const names = [...new Set([branch, on, now])].filter((name) => name !== "");
	const since = await beganAt(git, root, branch);
	const isOwn = async (name: string, remote: string, head: string) =>
		head === branch || !(await isTaken(git, root, { name, remote, since }, head));
	return { now, names, since, isOwn };
}

/** Where `remote` of the repository a folder is of is at GitHub, if it is. */
async function sourceOf(
	at: MachineHost,
	folder: StoredFolder,
	remote: string,
	root: Root,
): Promise<Source | undefined> {
	const repository = await repositoryOfRemote(at, folder.root, remote, root);
	if (repository === undefined) return undefined;
	return { key: [folder.machine, folder.place, projectKey(repository)].join("\n"), at, repository };
}

/** Asks about `branches` of one repository. */
async function heardOf({ at, repository }: Source, branches: readonly string[], root: Root): Promise<Heard> {
	const pulls = new Map<string, Found | null>();
	let trouble = "";
	const gh = ghOn(at, repository.host, root, GH_SECONDS);
	try {
		for (let from = 0; from < branches.length; from += AT_ONCE) {
			const some = branches.slice(from, from + AT_ONCE);
			const ran = await gh(askFor(repository, some), at.home);
			const heard = pullsIn(ran, repository, some);
			for (const [branch, pull] of heard.pulls) pulls.set(branch, pull);
			trouble ||= heard.trouble;
		}
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		trouble ||= (error as Error).message;
	}
	return { pulls, trouble };
}

/**
 * A thread with its pull request, to be asked about again at `next`; `isMerged`: it was merged, and that is still to be
 * seen to.
 */
type Landing = Asked & { readonly of: Of; readonly next: EpochMs; readonly isMerged: boolean };

/** How far a machine's clock may be from GitHub's, in seconds. */
const CLOCKS_APART = 300;

/** Keeps what was heard of one thread; gives it where it has a pull request. */
async function keptOf(
	known: Asking,
	asked: Asked,
	heard: ReadonlyMap<string, Heard>,
	root: Root,
): Promise<readonly Landing[]> {
	const { row, thread, heads, since } = asked;
	/** Whether a pull request was opened before the thread began: its branch had the same name. */
	const isOld = ({ url, createdAt }: Found) => url !== row.url && Date.parse(createdAt) / 1_000 < since - CLOCKS_APART;
	const found = heads
		.flatMap((head) => {
			const pull = heard.get(head.from.key)!.pulls.get(head.name);
			return pull && !isOld(pull) ? [{ ...head, pull }] : [];
		})
		// The newest first: by its number only within a repository.
		.toSorted((a, b) => b.pull.createdAt.localeCompare(a.pull.createdAt));
	const open = found.find(({ pull }) => !isOver(pull.state));
	const untold = heads.find(({ name, from }) => !heard.get(from.key)!.pulls.has(name));
	// Only an open one is it whatever the others are.
	if (untold !== undefined && open === undefined) {
		await later(known, row, RETRY_MS, heard.get(untold.from.key)!.trouble, root);
		return [];
	}
	const one = open ?? found[0];
	const next = nextOf(heads.length > 0, one?.pull, row, thread);
	const { id, next: planned } = row;
	const pull =
		one === undefined ? null : { ...factsOf(one.pull), commit: one.pull.commit, head: one.name, remote: one.remote };
	const isMerged = await known.pulls.answered({ id, asked: planned, pull, next }, root);
	// After that: of what is kept as over nobody is told.
	if (one !== undefined) await tellReady(known, one.pull, asked, root);
	return one === undefined ? [] : [{ ...asked, of: one, next, isMerged }];
}

/** Has people be told that a pull request is ready for review, once per commit and not while its thread is at work or goes on by itself. */
async function tellReady(known: Known, pull: Found, { row, thread }: Asked, root: Root): Promise<void> {
	const { url, number, title, state, commit } = pull;
	const { coordinator } = known;
	if (!isReady(state) || !pull.isKnown || !thread.here) return;
	const session = row.session as SessionId;
	const notices = await root.get(NoticeStore, {});
	const seen = { at: epochNow(), changedAt: epochOf(Date.parse(pull.updatedAt)) };
	if (!(await notices.ready({ coordinator, session, url, commit, ...seen }, root))) return;
	// As it is now: GitHub may have taken a while.
	const { working, goesOn, rows } = await standing(known, await ownOf(known, root), root);
	if (working.has(session) || goesOn.has(session) || rows.get(session)?.resolved === true) return;
	const news = { event: "review", session, key: `${url}:${commit}`, text: `#${number} ${title}`, url } as const;
	if (await notify(coordinator, news, root)) await notices.toldReady({ coordinator, url, commit }, root);
}

/** What is kept of a pull request. */
const factsOf = ({ number, url, title, state, failed }: Found): Pull => ({ number, url, title, state, failed });

/** When to ask about a thread's pull request next. */
function nextOf(atGitHub: boolean, pull: Pull | undefined, row: StoredPull, { touchedAt, resolved }: Thread): EpochMs {
	// Elsewhere there is nothing to ask.
	if (!atGitHub) return NO_TIME;
	// It is seen to once its thread is done, which asks, too.
	if (pull?.state === "merged" && !(row.isSettled && row.url === pull.url)) return epochPlus(epochNow(), RETRY_MS);
	return nextAsk(pull?.state, touchedAt, epochNow(), resolved);
}

/**
 * What of thread `session` keeps it from being done with though pull request `id` was merged: another of its pull
 * requests is open, or what it did in another repository is in none. Else its other ones, all over.
 */
async function othersOf(seeing: Seeing, known: Asking, { id, session }: StoredPull, root: Root) {
	const others = (await allFoldersOf(known.work, session, root)).filter((folder) => folder.id !== id);
	if (others.length === 0) return [];
	const pulls = (await pullsOf([session], root)).get(session)?.filter((pull) => pull.id !== id) ?? [];
	if (pulls.some(({ state }) => !isOver(state))) return "open";
	const pullOf = (folder: StoredFolder) => pulls.find((one) => one.id === folder.id);
	const more = await Promise.all(others.map((folder) => hasMore(seeing, folder, pullOf(folder), root)));
	return more.includes(true) ? "open" : pulls;
}

/** Whether a folder's own branches have commits that neither where it began nor its `pull` request has; so also where that can't be told. */
async function hasMore(
	seeing: Seeing,
	folder: StoredFolder,
	{ commit, remote, head }: Pick<StoredPull, "commit" | "remote" | "head"> = { commit: "", remote: "", head: "" },
	root: Root,
): Promise<boolean> {
	const at = await reached(seeing.keep(), folder.place, folder.machine, root);
	if (at === undefined) return true;
	const git = gitOn(at, root);
	const last = { commit, remote, head, base: folder.base };
	try {
		// Gone, or not to be read now: its branches only seem to be none.
		if ((await repositoryOf(git, folder.root)) === undefined) return true;
		const { names, isOwn } = await branchesOf(git, folder);
		const more = names.map(async (name) => (await isOwn(name, "", name)) && goesOn(git, folder.root, name, last));
		return (await Promise.all(more)).includes(true);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		// Its repository may be gone, which must not keep others from hearing of theirs.
		reportError("coordinator: a thread's other repository", error, root);
		return true;
	}
}

/** Resolves a thread whose pull request was merged, once it rests: at work, it may have more to come. */
async function landed(seeing: Seeing, known: Asking, { row, of, next, goesOn }: Landing, root: Root): Promise<void> {
	const { id, session } = row;
	const { coordinator, pulls, queue } = known;
	/** `true` once there is nothing more to wait for. */
	const settled = async () => {
		const at = await placed(session, root);
		const own = await ownOf(known, root);
		// Archived or elsewhere, it is seen to when it is back.
		if (at?.parent !== own.place) return true;
		// Also with work that waits for its folder or for room, or was just sent; news of what is over is none.
		const { items } = await queue.items.of.page({ coordinator }, QUEUE_MAX, root);
		if (items.some((item) => item.thread === session && !isNews(item.id))) return true;
		const { working, rows, threads, goesOn: goOn } = await standing(known, own, root);
		// Or that goes on after a usage limit: that run's end asks again.
		if (goOn.has(session)) return true;
		const thread = rows.get(session);
		const touchedAt = threads.find((one) => one.session === session)?.touchedAt ?? NO_TIME;
		// Its last run is still to be heard of, which would open it again.
		if (working.has(session) || touchedAt > (thread?.touchedAt ?? NO_TIME)) return false;
		// It waits for a person: their answer has it run, which asks again.
		if (thread?.asking === true) return true;
		// Told more after the merge, it has work that is in no pull request yet.
		if (await goesOn(of)) return true;
		// The last of them has it looked at again.
		const others = await othersOf(seeing, known, row, root);
		if (others === "open") return true;
		await queue.forget({ thread: session, coordinator }, root);
		if (thread?.resolved !== true) await marked(known, own, { thread: session, resolved: true }, root);
		await pulls.settle({ id, url: of.pull.url, asked: next, at: epochNow() }, root);
		for (const { id, url, state, next } of others)
			if (state === "merged") await pulls.settle({ id, url, asked: next, at: epochNow() }, root);
		seeing.bell.ring();
		seeing.next.ring();
		return true;
	};
	// Not while it is given more, which opens it again.
	await settles(() => giving(known, settled), root);
}
