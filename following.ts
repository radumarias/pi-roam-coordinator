// Has threads see to their own pull requests: when GitHub says that something happened at one, it is looked at in
// detail, and what is news to its thread (`follow.ts`) waits in the queue like other work, so the limit holds and nothing
// under way is disturbed. A thread that works, waits for a person, was stopped or is done with hears nothing; it is
// looked at again. As long as news waits it is kept up to date, and it counts as told once the thread hears it.

import type { Ctx, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import type { Bell } from "./bell.ts";
import { type CoordinatorId, isOver } from "./contract.ts";
import { CHECKS_MAX, FIRST, followText, logEnd, type News, newsIn, type Passed } from "./follow.ts";
import { FollowStore, NO_FOLLOWS_SET } from "./follow-store.ts";
import type { Run } from "./git.ts";
import type { Found } from "./github.ts";
import {
	asksAbout,
	asksChecks,
	asksDetails,
	asksLog,
	asksMay,
	checksIn,
	detailsIn,
	mayIn,
	type Place,
	placeOf,
	type Remark,
} from "./github-details.ts";
import { newsId, QueueStore } from "./queue-store.ts";
import { giving, type Queueing, toHear } from "./room.ts";
import { type Known, ownOf, pullsOf, type Standing, settles, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";
import { cut } from "./words.ts";
import type { StoredFolder } from "./work-store.ts";
import { ghOn, reached } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long one question may take, in seconds: a job's log may be long. */
const ASK_SECONDS = 120;

/** Of how many people it is asked at once whether they may push. */
const PEOPLE_MAX = 20;

/** How much of what a check says of itself is passed on. */
const ABOUT_MAX = 1_500;

/** What following needs of the plugin: the turns, the queue's bell and the machines. */
type Given = { readonly turns: Turns; readonly next: Bell; readonly keep: () => MachineKeep };

/** An open pull request where something happened, its thread, and where `gh` is asked about it. */
export type Open = Pick<Found, "url" | "number" | "stands"> &
	Pick<StoredFolder, "place" | "machine"> & {
		readonly coordinator: CoordinatorId;
		readonly session: SessionId;
		readonly host: string;
	};

/** Whether a Coordinator's threads see to their pull requests by themselves, and since when. */
export async function followsSet(coordinator: CoordinatorId, root: Root) {
	const { settings } = await root.get(FollowStore, {});
	return (await settings.one.page({ coordinator }, 1, root)).items[0] ?? NO_FOLLOWS_SET;
}

/** Has the thread of `open` hear what is news to it there, unless it can't now (see the file's head). */
export async function followUp({ turns, next, keep }: Given, open: Open, root: Root): Promise<void> {
	const { coordinator, session, url, number, stands } = open;
	const pull = placeOf(open.host, url);
	if (pull === undefined) return;
	const queue = await root.get(QueueStore, {});
	const known: Known & Queueing = { store: await root.get(CoordinatorStore, {}), queue, coordinator, turns, next };
	let found: Standing | undefined;
	const rests = async () => {
		found = await standing(known, await ownOf(known, root), root);
		return !found.working.has(session);
	};
	// Its run's end has this asked.
	if (!(await settles(rests, root)) || !mayHear(found!, session)) return;
	const at = await reached(keep(), open.place, open.machine, root);
	if (at === undefined) return;
	const gh = ghOn(at, open.host, root, ASK_SECONDS);
	const ask: Asks = async (argv) => gh(argv, at.home);
	const follows = await root.get(FollowStore, {});
	const kept = await follows.one({ session }, root);
	// Its repository may be called something else now: the comments are the same.
	const told = kept === null ? FIRST : kept.url === url ? kept.told : { ...FIRST, heard: kept.told.heard };
	const { others, ...looked } = await lookedAt(ask, pull, told.heard);
	const { since } = await followsSet(coordinator, root);
	const { news, after, isStuck, more } = newsIn(told, looked, since);
	const waited = kept?.waits ?? null;
	const waits = waited !== null && (await queue.text({ id: waited.id }, root)) !== "" ? waited : null;
	const isSaid = waits !== null && JSON.stringify(waits.told) === JSON.stringify(after);
	const text =
		news === undefined || isSaid ? "" : followText({ number, url, news, whys: await whysOf(ask, pull, news) });
	await giving(known, async () => {
		const now = await standing(known, await ownOf(known, root), root);
		// It may have heard what waited meanwhile.
		const isAsBefore = (await follows.one({ session }, root))?.waits?.id === kept?.waits?.id;
		if (now.working.has(session) || !mayHear(now, session) || !isAsBefore) return;
		const id = waits?.id ?? newsId();
		if (text !== "") {
			if (!(await queue.put({ id, coordinator, thread: session, ...toHear(text) }, root))) return;
			next.ring();
		} else if (news === undefined && waits !== null) await queue.remove({ id, coordinator }, root);
		const row = { coordinator, session, url, isStuck, others };
		// What waits, and what isn't all known yet, is looked at again however it stands then.
		await follows.keep(
			news === undefined
				? { ...row, told: after, waits: null, looked: more || looked.isHeldBack ? "" : stands }
				: { ...row, told, waits: { id, told: after }, looked: "" },
			root,
		);
	});
}

/** Whether news that waited under `id` may still be told to `thread`: it, its pull request and the settings may have changed. */
export async function isNewsStill(
	coordinator: CoordinatorId,
	{ id, thread }: { readonly id: string; readonly thread: string },
	found: Standing,
	root: Root,
): Promise<boolean> {
	// Cast: a thread's id, as `standing` gives it.
	const session = thread as SessionId;
	const { waits, url } = (await (await root.get(FollowStore, {})).one({ session }, root)) ?? { waits: null, url: "" };
	const pull = (await pullsOf([session], root)).get(session);
	const isIts = waits?.id === id && pull?.url === url && !isOver(pull.state);
	return isIts && mayHear(found, session) && (await followsSet(coordinator, root)).follows;
}

type Asks = (argv: readonly string[]) => ReturnType<Run>;

/** A pull request in detail, the comments by who may push alone and how many `others` there are; `heard`: known by id. */
async function lookedAt(ask: Asks, pull: Place, heard: readonly string[]) {
	const details = detailsIn((await ask(asksDetails(pull))).out);
	const said = details && (await ask(asksChecks(pull)));
	const checks = said?.code === 0 ? checksIn(said.out, details!.commit, Date.now()) : undefined;
	if (details === undefined || checks === undefined)
		throw new Error(`what GitHub says of ${pull.owner}/${pull.name}#${pull.number} can't be read`);
	const all = details.remarks;
	const isPassed = await passing(ask, pull, all, new Set(heard));
	const remarks = all.filter(isPassed).map(({ may: _may, ...one }): Passed => one);
	return { ...details, ...checks, remarks, others: all.length - remarks.length };
}

/** Tells whose comments are passed on; of those GitHub's answer leaves open it is asked, but not of what was heard. */
async function passing(ask: Asks, pull: Place, remarks: readonly Remark[], heard: ReadonlySet<string>) {
	const open = remarks.filter(({ id, may }) => may === null && !heard.has(id)).map(({ by }) => by);
	const pushers = new Set<string>();
	await Promise.all(
		[...new Set(open)].slice(-PEOPLE_MAX).map(async (login) => {
			const argv = asksMay(pull, login);
			if (argv !== undefined && mayIn((await ask(argv)).out)) pushers.add(login);
		}),
	);
	return ({ id, by, may }: Remark) => may ?? (heard.has(id) || pushers.has(by));
}

/** What the first of the checks that failed say of it, by their ids; without those GitHub doesn't tell now. */
async function whysOf(ask: Asks, pull: Place, { failed }: News): Promise<ReadonlyMap<string, string>> {
	const whys = new Map<string, string>();
	// One after the other: `gh` gets the logs of a whole run at once, and keeps them.
	for (const { id, isJob } of failed.slice(0, CHECKS_MAX)) {
		if (id === "") continue;
		const { code, out } = await ask(isJob ? asksLog(pull, id) : asksAbout(pull, id));
		// What `gh` says then is about the question.
		if (code === 0) whys.set(id, isJob ? logEnd(out) : cut(out.trim(), ABOUT_MAX));
	}
	return whys;
}

/** Whether a thread that rests may hear something: not while it asks a person, was stopped by one or is done with. */
function mayHear({ threads, rows }: Standing, session: SessionId): boolean {
	const live = threads.find((one) => one.session === session);
	const row = rows.get(session);
	return live !== undefined && live.summary?.run !== "stopped" && row?.asking !== true && row?.resolved !== true;
}
