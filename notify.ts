// Has people be told of something (`notify`): it is kept (`notice-store.ts`) for the page and for the loop that sends it
// on (`notices.ts`), once each and only where people want to hear of its kind.

import {
	type Ctx,
	type EpochMs,
	epochNow,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { openOf } from "./asked.ts";
import type { AlertEvent, CoordinatorId } from "./contract.ts";
import { NoticeStore } from "./notice-store.ts";
import type { Run } from "./run.ts";
import { placed } from "./standing.ts";
import { cut } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The longest text kept of a notice. */
const TEXT_MAX = 1_000;

/** Something to tell people of: `key` tells it from others of its kind, `url` its pull request, `requests` the questions it is about. */
export type News = {
	readonly event: AlertEvent;
	readonly session: SessionId;
	readonly key: string;
	readonly text: string;
	readonly url?: string;
	readonly requests?: readonly string[];
};

/** The id a notice is kept by. */
const idOf = (event: AlertEvent, key: string) => `${event}:${key}`;

/** The key of news that letter `id` waits for people (`letters.ts`), another each time. */
export const letterKey = (id: string): string => `${id}:${epochNow()}`;

/** The letter that the notice `id` is about, one with such a key. */
export const letterOf = (id: string): string => id.slice(idOf("asks", "").length).split(":")[0]!;

/** Has people be told of `news`, once, where they want to be; `false` where not everyone may see its session now. */
export async function notify(coordinator: CoordinatorId, news: News, root: Root): Promise<boolean> {
	const { event, session, key, text, url = "", requests = [] } = news;
	const at = await placed(session, root);
	if (at === undefined || at.private) return false;
	const notice = {
		id: idOf(event, key),
		event,
		session,
		name: at.name,
		text: cut(text, TEXT_MAX),
		url,
		requests: [...requests],
	};
	await (await root.get(NoticeStore, {})).add({ coordinator, ...notice, at: epochNow() }, root);
	return true;
}

/** What a run is to people beside its outcome: `isMissed`: something before it was; `isDone`: nothing waits for them after it. */
type Seen = { readonly isMissed: boolean; readonly isDone: boolean };

/**
 * Has people be told of what a run of `session` came to: its questions that wait for them, a failure, or its answer where
 * that `isDone`. Never fails: what the coordinator hears of it goes on.
 */
export async function notifyRun(
	coordinator: CoordinatorId,
	session: SessionId,
	{ run, outcome, text, asks, news, before }: Run,
	{ isMissed, isDone }: Seen,
	root: Root,
): Promise<void> {
	try {
		if (outcome === "answered") await (await root.get(NoticeStore, {})).mended({ coordinator, session }, root);
		if (isMissed) await notifyMissed(coordinator, session, before, root);
		const open = await openOf(asks, root);
		const requests = open.map(({ request }) => request);
		const told = (event: AlertEvent, text: string) =>
			notify(coordinator, { event, session, key: `${session}:${run}`, text, requests }, root);
		if (open.length > 0) await told("asks", open.map((one) => one.text).join("\n"));
		else if (outcome === "failed" && news) await told("fails", text);
		else if (outcome === "answered" && news && isDone) await told("done", text);
	} catch (error) {
		reportError("coordinator: telling people of a run", error, root);
	}
}

/** Has people be told that `session` did something nobody heard of, last at `at`. */
export async function notifyMissed(
	coordinator: CoordinatorId,
	session: SessionId,
	at: EpochMs,
	root: Root,
): Promise<void> {
	const text = "Something happened there that nobody heard of. It may have asked something: have a look.";
	await notify(coordinator, { event: "fails", session, key: `${session}:missed:${at}`, text }, root);
}
