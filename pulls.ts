// Threads' pull requests on the server. One loop (`servePulls`) asks GitHub about the branch of each thread that is due:
// right after its run ended, often while checks run, now and then while people are waited for. It asks with `gh`, on the
// machine the thread works on, as the person signed in there. Once one is merged, its thread is resolved, and its folder
// may go at once (`isDue`). Without `gh`, or signed out, threads work as before and the settings say so.

import {
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	NO_TIME,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, type MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import type { Bell } from "./bell.ts";
import { branchAt } from "./git.ts";
import { askFor, nextAsk, type Pull, pullIn, troubleIn } from "./github.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { PullStore, type StoredPull } from "./pull-store.ts";
import { type Known, ownOf } from "./standing.ts";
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
} from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How often the loop looks at what is due without being woken, and how many it takes at once. */
const LOOP_MS = 10_000;
const DUE_MAX = 200;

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
			/** The Coordinators under way, beside each other: one that answers slowly holds up no other. */
			const under = new Map<string, Promise<void>>();
			const seeing = { ...given, keep: () => connections.value };
			try {
				for (;;) {
					try {
						const due = await runtime.value.host.root(dueNow, ctx);
						for (const [coordinator, rows] of Map.groupBy(due, (row) => row.coordinator)) {
							if (under.has(coordinator)) continue;
							const asked = runtime.value.host
								.root((root) => askAbout(seeing, rows, root), ctx)
								.catch((error) => {
									if (ctx.abortSignal?.aborted !== true)
										reportError("coordinator: asking about pull requests", error, ctx);
								})
								.finally(() => under.delete(coordinator));
							under.set(coordinator, asked);
						}
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						reportError("coordinator: looking for pull requests", error, ctx);
					}
					await given.pulls.wait(LOOP_MS, ctx);
				}
			} finally {
				await Promise.allSettled(under.values());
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

/** Asks about the pull requests of one Coordinator's threads, one after the other; the rest later once `gh` can't tell. */
async function askAbout(seeing: Seeing, rows: readonly StoredPull[], root: Root): Promise<void> {
	const store = await root.get(PullStore, {});
	const known = {
		store: await root.get(CoordinatorStore, {}),
		work: await root.get(WorkStore, {}),
		coordinator: rows[0]!.coordinator,
		turns: seeing.turns,
	};
	const later = (row: StoredPull) =>
		store.later({ id: row.id, asked: row.next, next: epochOf(epochNow() + RETRY_MS) }, root);
	let trouble = "";
	for (const row of rows) {
		if (trouble !== "") {
			await later(row);
			continue;
		}
		try {
			await askOne(seeing, known, row, root);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			await later(row);
			if (!(error instanceof Trouble)) throw error;
			trouble = error.message;
			await store.set({ coordinator: known.coordinator, trouble }, root);
		}
	}
}

/** What keeps `gh` from telling of any pull request, in the words the settings show (`WorkShown.gh`). */
class Trouble extends Error {}

type Asking = Known & { readonly work: Parameters<typeof folderRow>[0] };

/** Asks about one thread's pull request, keeps the answer and sees to one that was merged. */
async function askOne(seeing: Seeing, known: Asking, row: StoredPull, root: Root): Promise<void> {
	const store = await root.get(PullStore, {});
	const { id, session, next: asked } = row;
	const folder = await folderRow(known.work, id, root);
	if (folder === undefined) {
		await store.drop({ id }, root);
		return;
	}
	const { coordinator } = folder;
	if (coordinator !== known.coordinator) {
		// Its thread was moved to another coordinated workspace.
		await store.ask({ id, coordinator, session, at: epochNow() }, root);
		return;
	}
	const threadNow = async () => (await threadsOf(known, [folder], root)).get(id);
	const thread = await threadNow();
	const at = thread === undefined ? undefined : await reached(seeing.keep(), folder.place, folder.machine, root);
	// Archived, which someone may take back, or out of reach.
	if (thread === undefined || at === undefined) {
		await store.later({ id, asked, next: epochOf(epochNow() + RETRY_MS) }, root);
		return;
	}
	const pull = await pullOf(at, folder, known, root);
	// Resolved without one, it gets none; elsewhere than at GitHub there is nothing to ask.
	const over = pull === undefined || (pull === null && thread.resolved);
	const next: EpochMs = over ? NO_TIME : nextAsk(pull?.state, thread.touchedAt, epochNow());
	if (!(await store.answered({ id, asked, pull: pull ?? null, next }, root)) || !pull) return;
	const until = epochNow() + SETTLE_MS;
	let now = await threadNow();
	while (now?.busy === true && epochNow() < until) {
		await sleep(SETTLE_MS / 10, root);
		now = await threadNow();
	}
	// At work, it may have more to come: seen to after that.
	if (now === undefined || now.busy) return;
	if (now.here && !now.resolved)
		await marked(known, await ownOf(known, root), { thread: session, resolved: true }, root);
	await store.settle({ id, number: pull.number, asked: next }, root);
	seeing.bell.ring();
	seeing.next.ring();
}

/**
 * The pull request of a thread's branch: of the one it is on, the one its folder had last or the one it began on;
 * `null` for none, `undefined` where the repository isn't at GitHub. Throws `Trouble` where `gh` can't tell.
 */
async function pullOf(
	at: MachineHost,
	{ root: repository, folder, on, branch, base }: StoredFolder,
	known: Asking,
	root: Root,
): Promise<Pull | null | undefined> {
	const now = await branchAt(gitOn(at, root), repository, folder);
	// `origin/main`, or a branch only here.
	const isBase = (name: string) => name === base || name === base.slice(base.indexOf("/") + 1);
	let found: Pull | null | undefined;
	for (const name of new Set([now, on, branch])) {
		if (name === "" || isBase(name)) continue;
		const where = await repositoryOfBranch(at, repository, name, root);
		if (where === undefined) continue;
		const options = { cwd: at.home, timeout: GH_SECONDS, env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } };
		const ran = await ranOn(at, askFor(where, name), options, GH_SAID, root);
		const trouble = troubleIn(ran);
		if (trouble !== "") throw new Trouble(trouble);
		try {
			found = pullIn(ran.out);
		} catch (error) {
			throw new Trouble((error as Error).message);
		}
		const { coordinator } = known;
		if ((await pullSettingsOf(coordinator, root)).trouble !== "")
			await (await root.get(PullStore, {})).set({ coordinator, trouble: "" }, root);
		if (found !== null) return found;
	}
	return found;
}
