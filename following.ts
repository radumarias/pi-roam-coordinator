// Has threads see to their own pull requests: when GitHub says that something happened at one, it is looked at in
// detail, and what is news to its thread (`follow.ts`) waits in the queue like other work, so the limit holds and nothing
// under way is disturbed. A thread that works, waits for a person, was stopped or is done with hears nothing; it is
// looked at again. As long as news waits it is kept up to date, and it counts as told once the thread hears it.

import { createHash } from "node:crypto";
import { type Ctx, epochNow, NO_TIME, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import type { Bell } from "./bell.ts";
import { type CoordinatorId, isOver } from "./contract.ts";
import { CHECKS_MAX, FIRST, followText, logEnd, type News, newsIn, type Passed } from "./follow.ts";
import { FollowStore } from "./follow-store.ts";
import type { Run } from "./git.ts";
import type { Found } from "./github.ts";
import {
	asksAbout,
	asksChecks,
	asksDetails,
	asksJobLog,
	asksLog,
	asksMay,
	asksWords,
	checksSaid,
	detailsIn,
	mayIn,
	type Place,
	placeOf,
	type Remark,
} from "./github-details.ts";
import { LimitStore } from "./limit-store.ts";
import { notify } from "./notify.ts";
import { newsId, QueueStore } from "./queue-store.ts";
import { giving, type Queueing, toHear } from "./room.ts";
import { followsOf, type Known, ownOf, pullsOf, rowsOf, type Standing, settles, standing } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";
import { cut } from "./words.ts";
import { firstOf, type StoredFolder } from "./work-store.ts";
import { askSoon, ghOn, reached } from "./worktrees.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long one question may take, in seconds: a job's log may be long. */
const ASK_SECONDS = 120;

/** How much of an answer is kept: all that was written at a large pull request. */
const SAID_MAX = 20_000_000;

/** Of how many people it is asked at once whether they may push. */
const PEOPLE_AT_ONCE = 10;

/** How much of what a check says of itself is passed on. */
const ABOUT_MAX = 1_500;

/** What following needs of the plugin: the turns, the queue's bell and the machines. */
type Given = { readonly turns: Turns; readonly next: Bell; readonly keep: () => MachineKeep };

/** An open pull request where something happened, the folder it is of (`id`), its thread, and where `gh` is asked about it. */
export type Open = Pick<Found, "url" | "number" | "stands"> &
	Pick<StoredFolder, "id" | "place" | "machine"> & {
		readonly coordinator: CoordinatorId;
		readonly session: SessionId;
		readonly host: string;
	};

/** Whether a Coordinator's threads see to their pull requests by themselves, and since when. */
export async function followsSet(coordinator: CoordinatorId, root: Root) {
	return (await root.get(FollowStore, {})).begin({ coordinator, at: epochNow() }, root);
}

/** Has the thread of `open` hear what is news to it there, unless it can't now (see the file's head). */
export async function followUp({ turns, next, keep }: Given, open: Open, root: Root): Promise<void> {
	const { id: folder, coordinator, session, url, number, stands } = open;
	const pull = placeOf(open.host, url);
	if (pull === undefined) return;
	const queue = await root.get(QueueStore, {});
	const known: Known & Queueing = { store: await root.get(CoordinatorStore, {}), queue, coordinator, turns, next };
	const rests = async () => !(await standing(known, await ownOf(known, root), root)).working.has(session);
	// Its run's end has this asked, also of one that goes on after a usage limit.
	if ((await (await root.get(LimitStore, {})).of({ session }, root)) !== null) return;
	if (!(await settles(rests, root))) return;
	const at = await reached(keep(), open.place, open.machine, root);
	if (at === undefined) return;
	const gh = ghOn(at, open.host, root, ASK_SECONDS, {}, SAID_MAX);
	const ask: Asks = async (argv) => gh(argv, at.home);
	const follows = await root.get(FollowStore, {});
	const kept = await follows.of({ id: folder, session }, root);
	// Its repository may be called something else now: the comments are the same.
	const told = kept === null ? FIRST : kept.url === url ? kept.told : { ...FIRST, heard: kept.told.heard };
	const asked = epochNow();
	const { others, ...looked } = await lookedAt(ask, pull, told.heard);
	const { since } = await followsSet(coordinator, root);
	const ended = (await rowsOf(known, [session], root)).get(session)?.touchedAt ?? NO_TIME;
	const { givenAt, doneAt: done } = kept ?? { givenAt: NO_TIME, doneAt: NO_TIME };
	// The first run to end since it heard the last news.
	const doneAt = done === NO_TIME && ended > givenAt && givenAt !== NO_TIME ? ended : done;
	const during = doneAt === NO_TIME ? {} : { during: { from: givenAt, to: doneAt } };
	const { news, after, isStuck, isOpen } = newsIn(told, looked, { since, ...during });
	const waits = kept?.waits ?? null;
	const words = news === undefined ? "" : wordsOf(url, news);
	const isThere = waits !== null && (await queue.text({ id: waits.id }, root)) !== "";
	const isSaid = isThere && waits.words === words && JSON.stringify(waits.told) === JSON.stringify(after);
	// Moved to another coordinated workspace, what waits is in the old one's queue.
	const isHere = isSaid && kept?.coordinator === coordinator;
	const text =
		news === undefined || isHere ? "" : followText({ number, url, news, whys: await whysOf(ask, pull, news) });
	await giving(known, async () => {
		const now = await standing(known, await ownOf(known, root), root);
		// It may have heard what waited meanwhile, and people may have switched this off.
		const isAsBefore = (await follows.of({ id: folder, session }, root))?.waits?.id === waits?.id;
		const isGone = isThere && (await queue.text({ id: waits.id }, root)) === "";
		if (now.working.has(session) || !isAsBefore || !(await followsSet(coordinator, root)).follows) return;
		if (isStuck && kept?.isStuck !== true) {
			const news = { session, key: `${url}:${looked.commit}`, text: `#${number}`, url };
			await notify(coordinator, { event: "fails", ...news }, root);
		}
		const row = {
			id: folder,
			coordinator,
			session,
			url,
			isStuck,
			others: others + after.aside.length,
			givenAt,
			doneAt,
		};
		// What it can't hear now, what waits, and what isn't all known yet is looked at again however it stands then.
		const again = { ...row, looked: "" };
		// Taken out as what was old by then.
		if (isGone) {
			await askSoon(session, root);
			return follows.keep({ ...again, told, waits: null }, root);
		}
		const isIts = isThere && kept?.coordinator === coordinator;
		if (isThere && !isIts) await queue.remove({ id: waits.id, coordinator: kept!.coordinator }, root);
		if (news === undefined) {
			if (isIts) await queue.remove({ id: waits.id, coordinator }, root);
			return follows.keep({ ...row, told: after, waits: null, looked: isOpen ? "" : stands }, root);
		}
		if (!mayHear(now, session)) return follows.keep({ ...again, told, waits: isIts ? waits : null }, root);
		// In place of what it said. One that was sent is seen to by who sent it.
		const id = isIts ? waits.id : newsId();
		if (text !== "" && !(await queue.put({ id, coordinator, thread: session, ...toHear(text) }, root))) return;
		next.ring();
		return follows.keep({ ...again, told, waits: { id, told: after, words, at: asked } }, root);
	});
}

/** What tells news from other news about the same: what was written, which its author may change, and where it goes. */
const wordsOf = (url: string, { base, remarks }: News) =>
	createHash("sha256")
		.update(JSON.stringify([url, base, remarks.map(({ text }) => text)]))
		.digest("hex");

/** Whether news that waited under `id` may still be told to `thread`: it, its pull request and the settings may have changed. */
export async function isNewsStill(
	coordinator: CoordinatorId,
	{ id, thread }: { readonly id: string; readonly thread: string },
	found: Standing,
	root: Root,
): Promise<boolean> {
	// Cast: a thread's id, as `standing` gives it.
	const session = thread as SessionId;
	const follow = (await followsOf([session], root)).get(session)?.find((one) => one.waits?.id === id);
	if (follow === undefined) return false;
	const { waits, url } = follow;
	const pull = (await pullsOf([session], root)).get(session)?.find((one) => one.id === follow.id);
	// What it did meanwhile may have mended it: its run's end has that looked at.
	const isSince = (found.rows.get(session)?.touchedAt ?? NO_TIME) > (waits?.at ?? NO_TIME);
	const isIts = !isSince && pull?.url === url && !isOver(pull.state);
	return isIts && mayHear(found, session) && (await followsSet(coordinator, root)).follows;
}

type Asks = (argv: readonly string[]) => ReturnType<Run>;

/** A pull request in detail, the comments by who may push alone and how many `others` there are; `heard`: known by id. */
async function lookedAt(ask: Asks, pull: Place, heard: readonly string[]) {
	const [said, ...words] = await Promise.all([asksDetails(pull), ...asksWords(pull)].map(ask));
	const isAll = [said!, ...words].every(({ code }) => code === 0);
	const details = isAll ? detailsIn(said!.out, words.map(({ out }) => out).join("\n")) : undefined;
	const checks = details && checksSaid(await ask(asksChecks(pull)), details, Date.now());
	const isPassed = details && (await passing(ask, pull, details.remarks, new Set(heard)));
	// Nothing is lost: it is asked again.
	if (details === undefined || checks === undefined || isPassed === undefined)
		throw new Error(`what GitHub says of ${pull.owner}/${pull.name}#${pull.number} can't be read`);
	const all = details.remarks;
	const remarks = all.filter(isPassed).map(({ may: _may, ...one }): Passed => one);
	return { ...details, ...checks, remarks, others: all.length - remarks.length };
}

/**
 * Tells whose comments are passed on; of those GitHub's answer leaves open it is asked, but not of what was heard.
 * Nothing where it can't be asked now.
 */
async function passing(ask: Asks, pull: Place, remarks: readonly Remark[], heard: ReadonlySet<string>) {
	const open = remarks.filter(({ id, may }) => may === null && !heard.has(id)).map(({ by }) => by);
	const people = [...new Set(open)];
	const pushers = new Set<string>();
	for (let from = 0; from < people.length; from += PEOPLE_AT_ONCE) {
		const some = people.slice(from, from + PEOPLE_AT_ONCE).map(async (login) => {
			const argv = asksMay(pull, login);
			const may = argv === undefined ? false : mayIn(await ask(argv));
			if (may === true) pushers.add(login);
			return may;
		});
		if ((await Promise.all(some)).includes(undefined)) return undefined;
	}
	return ({ id, by, may }: Remark) => may ?? (heard.has(id) || pushers.has(by));
}

/** What the first of the checks that failed say of it, by their ids; without those GitHub doesn't tell now. */
async function whysOf(ask: Asks, pull: Place, { failed }: News): Promise<ReadonlyMap<string, string>> {
	const whys = new Map<string, string>();
	// One after the other: `gh` gets the logs of a whole run at once, and keeps them.
	for (const { id, isJob } of failed.slice(0, CHECKS_MAX)) {
		if (id === "") continue;
		const steps = await ask(isJob ? asksLog(pull, id) : asksAbout(pull, id));
		const { code, out } = isJob && steps.code !== 0 ? await ask(asksJobLog(pull, id)) : steps;
		// What `gh` says then is about the question.
		if (code === 0) whys.set(id, isJob ? logEnd(out) : cut(out.trim(), ABOUT_MAX));
	}
	return whys;
}

/** Whether a thread that rests may hear something: not while it asks a person, was stopped by one or is done with. */
function mayHear({ threads, rows, folders }: Standing, session: SessionId): boolean {
	const folder = firstOf(folders.get(session));
	// Stopped before it began: what it was to hear waits until it is told more.
	if (folder !== undefined && folder.texts.length > 0 && !folder.due) return false;
	const live = threads.find((one) => one.session === session);
	const row = rows.get(session);
	return live !== undefined && live.summary?.run !== "stopped" && row?.asking !== true && row?.resolved !== true;
}
