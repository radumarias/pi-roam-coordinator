// Has threads see to their own pull requests: when GitHub says that something happened at one, it is looked at in
// detail, and what is news to its thread (`follow.ts`) waits in the queue like other work, so the limit holds and nothing
// under way is disturbed. A thread that works, waits for a person or is done with hears nothing; it is looked at again.

import { type Ctx, type PiRoamPrincipal, type Reference, type SessionId, sleep } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { asksDetails, asksLog, CHECKS_MAX, detailsIn, FIRST, followText, logEnd, type News, newsIn } from "./follow.ts";
import { type FollowStore, NO_FOLLOWS_SET } from "./follow-store.ts";
import type { Run } from "./git.ts";
import type { Found } from "./github.ts";
import { giving, type Queueing, wait } from "./room.ts";
import { type Known, ownOf, standing } from "./standing.ts";
import { lineOf } from "./words.ts";
import { ghOn, type Thread } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long one question may take, in seconds: a job's log may be long. */
const ASK_SECONDS = 120;

/** How long a thread is waited for that isn't shown idle yet. */
const SETTLE_MS = 5_000;

/** What following needs of a Coordinator. */
export type Following = Known & Queueing & { readonly follows: Reference<typeof FollowStore> };

/** An open pull request, its thread by its folder's id, and where `gh` is asked about it. */
export type Open = {
	readonly id: string;
	readonly session: SessionId;
	readonly thread: Thread;
	readonly pull: Found;
	readonly at: MachineHost;
	readonly host: string;
};

/** Whether a Coordinator's threads see to their pull requests by themselves. */
export async function isFollowing({ follows, coordinator }: Following, root: Root): Promise<boolean> {
	return ((await follows.settings.one.page({ coordinator }, 1, root)).items[0] ?? NO_FOLLOWS_SET).follows;
}

/** Has the thread of `open` hear what is news to it there, unless it can't now (see the file's head). */
export async function followUp(known: Following, open: Open, root: Root): Promise<void> {
	const { id, session, thread, pull, at, host } = open;
	const { follows, coordinator } = known;
	if (!thread.here || thread.private || thread.resolved) return;
	const { url, number } = pull;
	const kept = await follows.one({ id }, root);
	const before = kept?.url === url ? kept : { ...FIRST, looked: "" };
	if (before.looked === pull.stands) return;
	// Its run's end, which has this asked, is known a moment before it is shown idle.
	const until = Date.now() + SETTLE_MS;
	while (!(await mayHear(known, session, root)).may) {
		if (Date.now() > until) return;
		await sleep(SETTLE_MS / 10, root);
	}
	const gh = ghOn(at, host, root, ASK_SECONDS);
	const details = detailsIn((await gh(asksDetails(host, url) ?? [], at.home)).out, Date.now());
	if (details === undefined) return;
	const { news, after, isStuck, more } = newsIn(before, details);
	if (news !== undefined) {
		const text = followText({ number, url, news, logs: await logsOf(gh, open, news) });
		if (!(await toHear(known, session, text, root))) return;
	}
	const looked = more || details.goesOn ? "" : pull.stands;
	await follows.keep({ ...after, id, coordinator, session, url, looked, isStuck, others: details.others }, root);
}

/** The ends of the logs of the jobs that failed, by their numbers; without those GitHub doesn't give now. */
async function logsOf(gh: Run, { host, pull, at }: Open, { failed }: News): Promise<ReadonlyMap<string, string>> {
	const jobs = failed.slice(0, CHECKS_MAX).flatMap(({ job }) => (job === "" ? [] : [job]));
	const logs = await Promise.all(
		jobs.map(async (job) => [job, logEnd((await gh(asksLog(host, pull.url, job), at.home)).out)] as const),
	);
	return new Map(logs);
}

/** Whether thread `session` may hear something now: not while it works, asks a person or is done with. */
async function mayHear(known: Following, session: SessionId, root: Root) {
	const found = await standing(known, await ownOf(known, root), root);
	const row = found.rows.get(session);
	const isHere = found.threads.some((one) => one.session === session);
	const isHeld = found.working.has(session) || row?.asking === true || row?.resolved === true;
	return { may: isHere && !isHeld, found };
}

/** Has `text` wait for thread `session` behind other work; `false` where it can't hear it any more (see `mayHear`). */
function toHear(known: Following, session: SessionId, text: string, root: Root): Promise<boolean> {
	return giving(known, async () => {
		const { may, found } = await mayHear(known, session, root);
		if (!may) return false;
		await wait(known, session, { title: "", text, line: lineOf(text), model: null, code: false }, found, root);
		return true;
	});
}
