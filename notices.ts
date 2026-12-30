// What people are told of while they look elsewhere (`notify.ts`): kept for the page, which shows it in browsers that want
// it, and sent to the address a Coordinator's people gave, by a loop here (`serveNotices`): what happened meanwhile goes
// in one alert, and one that couldn't go is tried again for about an hour. Nothing goes of a thread that is Private,
// archived or elsewhere, or where nobody is waited for any more, also when it became so before the alert went.
//
// An address is as good as a password: it is never shown again, and what its server answers is nobody's to read but for
// the status. One inside the server's own network, also by a name that leads there, is only for who may use its computer.

import {
	type Ctx,
	contribute,
	epochNow,
	epochPlus,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	PublicBase,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { type Address, addressIn, type Message, messageOf, triesAgainIn, writtenAs } from "./alert-message.ts";
import { openOf } from "./asked.ts";
import { Bell } from "./bell.ts";
import { thisMachine } from "./cloning.ts";
import { type AlertsShown, isOver, isReady, type SetAlerts } from "./contract.ts";
import { LetterStore } from "./letter-store.ts";
import { messages } from "./messages.ts";
import { type AlertSetting, NO_ALERTS_SET, NoticeStore, type Waiting } from "./notice-store.ts";
import { keyOf } from "./notify.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { whenDue } from "./scope.ts";
import { send } from "./send.ts";
import { followsOf, type Known, namedAt, type Own, ownOf, placed, pullsOf, rowsOf } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, inWorkspace } from "./threads.ts";
import type { Turns } from "./turns.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long a service may take to answer. */
const ANSWER_MS = 15_000;

/** The most notices whose changes are followed; the loop looks after the others by itself. */
const FOLLOWED = 100;

/** Sends what waits, for as long as the plugin runs (see the file's head). */
export function serveNotices(host: FacetHost<PiRoamPrincipal>, turns: Turns): void {
	contribute(host, coordinatorPlugin.id("notice-loop"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const waits = self.liveQuery(self.get(NoticeStore, {}).waits.all, {}, { first: FOLLOWED });
		const bell = new Bell();
		self.on(waits, async () => bell.ring());
		self.onLive((ctx) =>
			whenDue(
				{
					host: () => runtime.value.host,
					bell,
					look: async (now, root) => {
						const { due, next } = await (await root.get(NoticeStore, {})).due({ at: now }, root);
						return { due: new Map(due.map((coordinator) => [coordinator, null])), next };
					},
					act: async (coordinator, _due, root) =>
						sendAll({ store: await root.get(CoordinatorStore, {}), coordinator, turns }, root),
					what: "sending alerts",
				},
				ctx,
			),
		);
		return {};
	});
}

/** Sends all that waits of one Coordinator in one alert. */
async function sendAll(known: Known, root: Root): Promise<void> {
	const { coordinator } = known;
	const store = await root.get(NoticeStore, {});
	const rows = await store.waiting({ coordinator, at: epochNow() }, root);
	const setting = await store.setting({ coordinator }, root);
	const own = await ownOf(known, root);
	const nameOf = await waitedFor(known, own, rows, root);
	const names = await Promise.all(rows.map((row) => (setting.events.includes(row.event) ? nameOf(row) : undefined)));
	const told = rows.flatMap((row, at) => (names[at] === undefined ? [] : [{ ...row, name: names[at] }]));
	const gone = rows.filter((_, at) => names[at] === undefined).map(({ id }) => id);
	if (gone.length > 0) await store.dropped({ coordinator, ids: gone }, root);
	if (told.length === 0) return;
	const at = await projectOf(own, setting, root);
	const message = messageOf(
		told.map((one) => ({ ...one, link: one.url || at.linkTo(one.session), isPull: one.url !== "" })),
		at,
	);
	const { address: tried } = setting;
	const { trouble, isPassing } = await post(setting, message, root);
	const again = isPassing ? told.filter(({ tries }) => triesAgainIn(tries + 1) !== undefined) : [];
	const done = told.filter((one) => !again.includes(one));
	if (done.length > 0) await store.sent({ coordinator, ids: done.map(({ id }) => id), tried, trouble }, root);
	if (again.length > 0) {
		const next = epochPlus(epochNow(), triesAgainIn(Math.max(...again.map(({ tries }) => tries)) + 1)!);
		await store.later({ coordinator, ids: again.map(({ id }) => id), tried, at: next, trouble }, root);
	}
}

/**
 * What the thread of one of `rows` is called; `undefined` where not everyone may see it, or, of one tried before, where
 * nobody is waited for there any more: its question was answered, or someone saw to it. At once that isn't asked, as what
 * tells it may not be written yet.
 */
async function waitedFor(known: Known, own: Own, rows: readonly Waiting[], root: Root) {
	const sessions = [...new Set(rows.filter(({ tries }) => tries > 0).map(({ session }) => session))];
	const [threads, pulls, follows, letters] = await Promise.all([
		rowsOf(known, sessions, root),
		pullsOf(sessions, root),
		followsOf(sessions, root),
		root.get(LetterStore, {}),
	]);
	const isSettled = async ({ id, event, session, requests, url }: Waiting) => {
		const thread = threads.get(session);
		const pull = url === "" ? undefined : pulls.get(session)?.find((one) => one.url === url);
		const follow = follows.get(session)?.find((one) => one.url === url);
		switch (event) {
			case "asks": {
				// Without questions it is about a letter (`letters.ts`), by whose id it is kept.
				if (requests.length === 0) return (await letters.one({ id: keyOf(event, id) }, root))?.to !== "";
				const asked = requests.map((request) => ({ request }));
				return (await openOf(asked, root)).length === 0;
			}
			case "review":
				return thread?.resolved === true || (pull !== undefined && !isReady(pull.state));
			case "fails":
				if (thread?.resolved === true) return true;
				return pull !== undefined && (isOver(pull.state) || follow?.isStuck === false);
			case "done":
				// People want to hear of it, whatever came after.
				return false;
		}
	};
	return async (row: Waiting) =>
		row.tries > 0 && (await isSettled(row)) ? undefined : namedAt(own, row.session, root);
}

/** The project as an alert names it, and the addresses of its places as people open them (`""`: nobody said where that is). */
async function projectOf({ place }: Own, setting: AlertSetting, root: Root) {
	const project = (await placed(place, root))?.name ?? "";
	// The page may have been open at an address that only its computer has.
	const base = ((await root.get(PublicBase, {})).base.value ?? setting.base).replace(/\/+$/, "");
	const linkTo = (workspace: string) => (base === "" ? "" : `${base}/at/w/${workspace}`);
	return { project, link: linkTo(place), linkTo };
}

/**
 * Sends `message`; `trouble`: the status it was refused with, `inside` where it may not go, or `away` (`""`: it arrived);
 * `isPassing`: that may pass.
 */
async function post({ address, form, isAnywhere }: AlertSetting, message: Message, ctx: Root) {
	const { abortSignal: signal } = withAbortSignal(AbortSignal.timeout(ANSWER_MS), ctx);
	try {
		const status = await send(address, writtenAs(form, message), { isAnywhere }, signal!);
		if (status === "inside") return { trouble: status, isPassing: false };
		return { trouble: status >= 200 && status < 300 ? "" : `${status}`, isPassing: status === 429 || status >= 500 };
	} catch {
		ctx.abortSignal?.throwIfAborted();
		return { trouble: "away", isPassing: true };
	}
}

/** What people are told of, and where, as they see it: never the whole address. */
export function shownAlerts({ events, address, trouble } = NO_ALERTS_SET): AlertsShown {
	return { events, to: URL.parse(address)?.host ?? "", trouble };
}

/** Changes what people are told of, and where: a person's to do, in the workspace. */
export function setAlerts(acting: Acting, opened: Own["place"], changes: SetAlerts, ctx: Root): Promise<null> {
	const { coordinator, caller } = acting;
	const { address, form, base, events } = changes;
	const act = async (own: Own, root: Root) => {
		if (caller.kind !== "person") throw forbidden("coordinator: a person sets what people are told of");
		const store = await root.get(NoticeStore, {});
		const typed = address?.trim() ?? "";
		const goes = typed === "" ? undefined : addressIn(typed);
		if (typed !== "" && goes === undefined)
			throw invalid("args", "coordinator: that is no address alerts can be sent to", {
				message: messages.message("alertAddressNone"),
			});
		const isAnywhere = goes !== undefined && (await mayGoInside(acting, own, goes, root));
		const page = base === undefined ? undefined : addressIn(base)?.url;
		const set = {
			...(events === undefined ? {} : { events: [...new Set(events)] }),
			...(address === undefined ? {} : { address: goes?.url.href ?? "", isAnywhere }),
			...(form === undefined ? {} : { form }),
			...(page === undefined ? {} : { base: page.origin }),
		};
		return store.set({ coordinator, ...set }, root);
	};
	return inWorkspace(acting, opened, act, ctx);
}

/**
 * Whether `address` may lead into the server's own network, as it may for who may use the computer Pi runs on; refused
 * where it does openly and may not.
 */
async function mayGoInside({ caller }: Acting, { place }: Own, { isPublic }: Address, root: Root): Promise<boolean> {
	const machine = await thisMachine(root);
	const answer = machine && (await machineAnswer(await root.get(Things, {}), place, machine, caller, root));
	if (answer !== undefined && machineAvailable(caller, answer)) return true;
	if (isPublic) return false;
	throw forbidden("coordinator: only an https address on the internet", {
		message: messages.message("alertAddressInside"),
	});
}

/** Sends an alert that says it is a test; refused with what is in the way (see `setAlerts` for who may). */
export function testAlert(acting: Acting, opened: Own["place"], ctx: Root): Promise<null> {
	const { coordinator, caller } = acting;
	const act = async (own: Own, root: Root) => {
		if (caller.kind !== "person") throw forbidden("coordinator: a person tries alerts");
		const store = await root.get(NoticeStore, {});
		const setting = await store.setting({ coordinator }, root);
		if (setting.address === "") throw invalid("args", "coordinator: there is no address to send alerts to");
		const { project, link } = await projectOf(own, setting, root);
		const message = { title: `${project}: this is a test`, text: "Alerts arrive here.", link };
		const { trouble } = await post(setting, message, root);
		await store.sent({ coordinator, ids: [], tried: setting.address, trouble }, root);
		if (trouble !== "")
			throw invalid("args", `coordinator: the alert did not arrive: ${trouble}`, {
				message: messages.message("alertTrouble", trouble),
			});
		return null;
	};
	return inWorkspace(acting, opened, act, ctx);
}
