// Has threads see to their own pull requests: when GitHub says that something happened at one, it is looked at in
// detail, and what is news to its thread (`follow.ts`) waits in the queue like other work, so the limit holds and nothing
// under way is disturbed. A thread that works, waits for a person or is done with hears nothing; it is looked at again.

import type { Ctx, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import type { Bell } from "./bell.ts";
import type { CoordinatorId } from "./contract.ts";
import {
	asksDetails,
	asksLog,
	CHECKS_MAX,
	detailsIn,
	FIRST,
	followText,
	logEnd,
	type News,
	newsIn,
	type Place,
	placeOf,
} from "./follow.ts";
import { FollowStore, NO_FOLLOWS_SET } from "./follow-store.ts";
import type { Run } from "./git.ts";
import type { Found } from "./github.ts";
import { QueueStore } from "./queue-store.ts";
import { giving, type Queueing, toHear, wait } from "./room.ts";
import { type Known, ownOf, settles, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";
import type { StoredFolder } from "./work-store.ts";
import { ghOn, reached } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long one question may take, in seconds: a job's log may be long. */
const ASK_SECONDS = 120;

/** What following needs of the plugin: the turns, the queue's bell and the machines. */
type Given = { readonly turns: Turns; readonly next: Bell; readonly keep: () => MachineKeep };

/** An open pull request where something happened, its thread, and where `gh` is asked about it. */
export type Open = Pick<Found, "url" | "number" | "stands"> &
	Pick<StoredFolder, "place" | "machine"> & {
		readonly coordinator: CoordinatorId;
		readonly session: SessionId;
		readonly host: string;
	};

/** Whether a Coordinator's threads see to their pull requests by themselves. */
export async function isFollowing(coordinator: CoordinatorId, root: Root): Promise<boolean> {
	const { settings } = await root.get(FollowStore, {});
	return ((await settings.one.page({ coordinator }, 1, root)).items[0] ?? NO_FOLLOWS_SET).follows;
}

/** Has the thread of `open` hear what is news to it there, unless it can't now (see the file's head). */
export async function followUp({ turns, next, keep }: Given, open: Open, root: Root): Promise<void> {
	const { coordinator, session, url, number, stands } = open;
	const pull = placeOf(open.host, url);
	if (pull === undefined) return;
	const known: Known & Queueing = {
		store: await root.get(CoordinatorStore, {}),
		queue: await root.get(QueueStore, {}),
		coordinator,
		turns,
		next,
	};
	// Its run's end has this asked.
	let now = "works";
	const rests = async () => {
		({ now } = await hears(known, session, root));
		return now !== "works";
	};
	if (!(await settles(rests, root)) || now !== "yes") return;
	const at = await reached(keep(), open.place, open.machine, root);
	if (at === undefined) return;
	const gh = ghOn(at, open.host, root, ASK_SECONDS);
	const details = detailsIn((await gh(asksDetails(pull), at.home)).out, Date.now());
	if (details === undefined) return;
	const follows = await root.get(FollowStore, {});
	const kept = await follows.one({ session }, root);
	const { news, after, isStuck, more } = newsIn(kept !== null && kept.url === url ? kept : FIRST, details);
	if (news !== undefined) {
		const text = followText({ number, url, news, logs: await logsOf(gh, pull, at.home, news) });
		const isTold = await giving(known, async () => {
			const { now, found } = await hears(known, session, root);
			if (now !== "yes") return false;
			await wait(known, session, toHear(text), found, root);
			return true;
		});
		if (!isTold) return;
	}
	// What is held back is looked at again, however it stands then.
	const looked = more || details.isHeldBack ? "" : stands;
	await follows.keep({ ...after, coordinator, session, url, looked, isStuck, others: details.others }, root);
}

/** The ends of the logs of the jobs that failed, by their numbers; without those GitHub doesn't give now. */
async function logsOf(gh: Run, pull: Place, home: string, { failed }: News): Promise<ReadonlyMap<string, string>> {
	const logs = new Map<string, string>();
	// One after the other: `gh` gets those of a whole run at once, and keeps them.
	for (const { job } of failed.slice(0, CHECKS_MAX))
		if (job !== "") logs.set(job, logEnd((await gh(asksLog(pull, job), home)).out));
	return logs;
}

/** Whether thread `session` may hear something `now`: not while it works, asks a person or is done with. */
async function hears(known: Known, session: SessionId, root: Root) {
	const found = await standing(known, await ownOf(known, root), root);
	const row = found.rows.get(session);
	const isHere = found.threads.some((one) => one.session === session);
	if (found.working.has(session)) return { now: "works", found };
	return { now: isHere && row?.asking !== true && row?.resolved !== true ? "yes" : "no", found };
}
