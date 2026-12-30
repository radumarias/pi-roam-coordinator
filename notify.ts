// Has people be told of something (`notify`): it is kept (`notice-store.ts`) for the page and for the loop that sends it
// on (`notices.ts`), once each and only where people want to hear of its kind.

import { type Ctx, epochNow, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import type { AlertEvent, CoordinatorId } from "./contract.ts";
import { NoticeStore } from "./notice-store.ts";
import type { Question, Run } from "./run.ts";
import { placed } from "./standing.ts";
import { cut } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The longest text kept of a notice. */
const TEXT_MAX = 1_000;

/** Something to tell people of: `key` tells it from others of its kind, `url` its pull request. */
export type News = {
	readonly event: AlertEvent;
	readonly session: SessionId;
	readonly key: string;
	readonly text: string;
	readonly url?: string;
};

/** Has people be told of `news`, once, where they want to be. */
export async function notify(coordinator: CoordinatorId, news: News, root: Root): Promise<void> {
	const { event, session, key, text, url = "" } = news;
	const at = await placed(session, root);
	if (at === undefined || at.private) return;
	const notice = { id: `${event}:${key}`, event, session, name: at.name, text: cut(text, TEXT_MAX), url };
	await (await root.get(NoticeStore, {})).add({ coordinator, ...notice, at: epochNow() }, root);
}

/**
 * Has people be told of what a run of `session` came to: its questions that wait for them (`isOpen`), a failure, or its
 * answer where that is news and nothing waits for them (`isLoud`).
 */
export async function notifyRun(
	coordinator: CoordinatorId,
	session: SessionId,
	{ run, outcome, text, asks, news }: Run,
	{ isLoud, isOpen }: { readonly isLoud: boolean; readonly isOpen: (question: Question) => Promise<boolean> },
	root: Root,
): Promise<void> {
	const areOpen = await Promise.all(asks.map(isOpen));
	const open = asks.filter((_, at) => areOpen[at]);
	const told = (event: AlertEvent, text: string) =>
		notify(coordinator, { event, session, key: `${session}:${run}`, text }, root);
	if (open.length > 0) await told("asks", open.map((one) => one.text).join("\n"));
	else if (outcome === "failed" && news) await told("fails", text);
	else if (outcome === "answered" && isLoud) await told("done", text);
}
