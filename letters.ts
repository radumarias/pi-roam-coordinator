// What a coordinator writes to another project's (`write`). It waits until an Editor here has read it and lets it go, once
// or from now on (`decideLetter`), and only one who may write in that project themselves: a coordinator reaches nowhere
// its people don't. Each message brings one answer back without asking. Roam's own messages between agents would go
// past that: they stay within the project (`isElsewhere`).

import {
	type Ctx,
	callerKeyOf,
	contribute,
	type FacetHost,
	foldName,
	forbidden,
	idOf,
	invalid,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type Static,
	sleep,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	type CoordinatorId,
	CoordinatorKind,
	type DecideLetter,
	LETTERS_MAX,
	type Letter,
	LINKS_MAX,
	type Write,
	type Written,
} from "./contract.ts";
import { type Kept, LetterStore } from "./letter-store.ts";
import { messages } from "./messages.ts";
import { letterKey, notify } from "./notify.ts";
import { toItsEnd } from "./pausing.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { deniedText, letterText } from "./prompts.ts";
import { authorNamed } from "./reports.ts";
import { scoped } from "./scope.ts";
import { coordinatorRow, isHome, namedAt, type Own, ownOf, placed } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import { type Acting, asCoordinator, asPerson } from "./threads.ts";
import type { Turns } from "./turns.ts";
import { inOneLine, lineOf, mustBeSeen } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long the session of another project's coordinator may take to hear a letter: it may have to start. */
const ARRIVES_MS = 60_000;

const ONLY_PEOPLE = "people let a message to another project go";

/** Has a Coordinator's letters written and decided on one after another, each to its end: one that went mustn't wait still. */
const inTurn = <T>(asked: Acting, act: (acting: Acting, root: Root) => Promise<T>) =>
	asked.turns.in(`letters:${asked.coordinator}`, () => toItsEnd(asked, act));

/** Writes to another project's coordinator (see `CoordinatorKind.write`), or answers it. */
export function write(asked: Acting, { project, answers, message }: Write): Promise<Static<typeof Written>> {
	const { coordinator } = asked;
	const act = async (acting: Acting, own: Own, root: Root): Promise<Static<typeof Written>> => {
		mustBeSeen(message, project ?? "");
		if ((project === undefined) === (answers === undefined))
			throw invalid("args", "coordinator: name either the project to write to or the message you answer");
		if (project === undefined) {
			await answer(acting, own, answers!, message, root);
			return { as: "sent" };
		}
		const letters = await root.get(LetterStore, {});
		const letter = { id: uuidv7(), coordinator, project: inOneLine(project), text: message };
		const there = await allowed(acting, own, letter.project, root);
		if (there !== undefined) {
			await mustHear(there, root);
			await letters.put({ ...letter, to: there.coordinator }, root);
			try {
				await send(own, there, letter, true, root);
				return { as: "sent" };
			} catch (error) {
				reportError("coordinator: sending a message to another project", error, root);
				await tellPeople(own, letter, root);
				return { as: "waits" };
			}
		}
		if (!(await letters.put({ ...letter, to: "" }, root)))
			throw invalid(
				"args",
				`coordinator: at most ${LETTERS_MAX} messages wait at once: people have to decide on some first.`,
			);
		await tellPeople(own, letter, root);
		return { as: "waits" };
	};
	return inTurn(asked, (acting, root) => asCoordinator(acting, (own, root) => act(acting, own, root), root));
}

/** Has people be told, each time anew, that a letter waits for them; it does, whether or not they are. */
async function tellPeople(
	{ coordinator, session }: Own,
	{ id, project, text }: Pick<Letter, "id" | "project" | "text">,
	root: Root,
): Promise<void> {
	try {
		const news = {
			event: "asks",
			session,
			key: letterKey(id),
			text: `Wants to write to "${project}": ${lineOf(text)}`,
		} as const;
		await notify(coordinator, news, root);
	} catch (error) {
		reportError("coordinator: telling people of a message to another project", error, root);
	}
}

/**
 * The coordinator that this one always may write to as `project`. That is over once its project has another name than
 * people allowed, as anyone there may give it one, or once who allowed it may no more write there themselves or decide
 * here.
 */
async function allowed(acting: Acting, here: Own, project: string, root: Root): Promise<Own | undefined> {
	const { coordinator, store } = acting;
	const letters = await root.get(LetterStore, {});
	const links = (await letters.links.of.page({ coordinator }, LINKS_MAX, root)).items;
	const named = links.filter(({ name }) => isCalled(name, project));
	if (named.length === 0) return undefined;
	const others = (await store.coordinators.all.page({}, 1_000, root)).items.filter(
		(other) => other.coordinator !== coordinator,
	);
	const now = await Promise.all(others.map(async (row) => ({ row, name: await nameOf(row.place, root) })));
	const still = named.map(async ({ to, name, by }) => {
		const there = now.find(({ row }) => row.coordinator === to);
		const own = there?.name === name ? await ownOf({ ...acting, coordinator: to }, root) : undefined;
		const holds = own && (await may(by, "mark", own, root)) && (await may(by, "configure", here, root));
		if (holds) return own;
		await letters.unlink({ coordinator, to }, root);
		return undefined;
	});
	const [one] = (await Promise.all(still)).filter((own) => own !== undefined);
	// Where another one is called so, too, that may be meant.
	return now.filter(({ name }) => isCalled(name, project)).length === 1 ? one : undefined;
}

/** What the project at `place` is called now, in one line; `""`: it is archived or gone. */
const nameOf = async (place: WorkspaceId, root: Root) => inOneLine((await placed(place, root))?.name ?? "");

/** Whether a project called `name` is what `project` names. */
const isCalled = (name: string, project: string) => name !== "" && foldName(name) === foldName(project);

/**
 * Whether `person` themselves may write to the coordinator in `there` (`mark`), or decide what it writes (`configure`): in
 * its workspace, not in one of its threads alone.
 */
async function may(
	person: PersonId,
	tick: "mark" | "configure",
	{ place, coordinator }: Own,
	root: Root,
): Promise<boolean> {
	const callerKey = callerKeyOf({ kind: "person", person });
	const things = await root.get(Things, {});
	const answer = await things.answerOf({ workspace: place, thing: coordinator, callerKey }, root);
	return answer?.ticks.includes(tick) === true;
}

/** Answers the letter `id`, once: the one it went to answers the one it came from. */
async function answer(acting: Acting, own: Own, id: string, text: string, root: Root): Promise<void> {
	const letters = await root.get(LetterStore, {});
	const letter = await letters.one({ id }, root);
	if (letter?.tried !== acting.coordinator)
		throw invalid(
			"args",
			`coordinator: message "${id}" can't be answered: it was, or never came here. Write to its project.`,
		);
	const { coordinator } = letter;
	const there = await ownOf({ ...acting, coordinator }, root);
	await mustHear(there, root);
	const replies = async () => {
		if (!(await letters.replies({ id, text }, root)))
			throw invalid(
				"args",
				`coordinator: message "${id}" was answered in other words, which may have arrived: send "${letter.reply}"`,
			);
	};
	await deliver(own, there, { id, text, answers: letter.line }, replies, root);
	await letters.drop({ coordinator, id }, root);
}

/** Refuses to go on where the coordinator in `there` hears nobody now. */
async function mustHear(there: Own, root: Root): Promise<void> {
	if (there.session === "" || (await namedAt(there, there.session, root)) === undefined)
		throw forbidden("coordinator: the one there hears nobody now: its session is Private, or not in its place", {
			message: messages.message("letterAway"),
		});
}

/**
 * Has the coordinator in `there` hear a letter of the one in `own`, or what it `answers` to one: that one's first line.
 * Sent again, it is heard once. `goes` notes that it does, right before.
 */
async function deliver(
	own: Own,
	there: Own,
	letter: Pick<Letter, "id" | "text"> & { readonly answers?: string },
	goes: () => Promise<void>,
	root: Root,
): Promise<void> {
	const { id, answers } = letter;
	const from = await nameOf(own.place, root);
	const said = { text: letterText({ ...letter, from }), author: authorNamed(from) };
	const requestId = `coordinator:${answers === undefined ? "letter" : "answer"}:${id}`;
	const before = async () => {
		await mustHear(there, root);
		await goes();
	};
	await say(there.session, { ...said, requestId }, before, root);
}

/** What a session hears, once for one `requestId`. */
type Heard = { readonly text: string; readonly author: ReturnType<typeof authorNamed>; readonly requestId: string };

/**
 * Has `session` hear something once its run has ended, after `before`: that is done once the session is up, as that may
 * take a while, and may refuse. Refused, too, where it all takes too long.
 */
async function say(session: SessionId, said: Heard, before: () => Promise<void>, root: Root): Promise<void> {
	const over = new AbortController();
	const ctx = withAbortSignal(over.signal, root);
	let isOut = false;
	const late = sleep(ARRIVES_MS, ctx).then(() => {
		const [why, text] = isOut
			? (["It may still arrive: send nothing else in its place", "letterLate"] as const)
			: (["Nothing was sent: try again later", "letterSlow"] as const);
		throw invalid("args", `coordinator: the session there takes too long. ${why}`, {
			message: messages.message(text),
		});
	});
	const arrives = async () => {
		const control = await root.get(SessionControl, { session });
		// Its worker is up once it answered: from here to the send nothing waits.
		await control.answer({}, ctx);
		ctx.abortSignal?.throwIfAborted();
		isOut = true;
		await before();
		await control.send({ ...said, whenBusy: "followUp" }, ctx);
	};
	try {
		await Promise.race([arrives(), late]);
	} finally {
		// What still waits ends.
		late.catch(() => undefined);
		over.abort();
	}
}

/**
 * Has a letter arrive at the coordinator in `there`, `isAllowed` where people let it write there by itself, which they may
 * take back until it goes; it waits for people where that fails.
 */
async function send(
	own: Own,
	there: Own,
	{ id, text }: Pick<Letter, "id" | "text">,
	isAllowed: boolean,
	root: Root,
): Promise<void> {
	const { coordinator } = own;
	const letters = await root.get(LetterStore, {});
	const goes = async () => {
		const links = isAllowed ? (await letters.links.of.page({ coordinator }, LINKS_MAX, root)).items : [];
		if (isAllowed && !links.some(({ to }) => to === there.coordinator))
			throw forbidden("coordinator: people took back that it may write there by itself");
		// Known before it goes, as the server may end between.
		await letters.goes({ id, to: there.coordinator }, root);
	};
	try {
		await deliver(own, there, { id, text }, goes, root);
	} catch (error) {
		await letters.waits({ id }, root);
		throw error;
	}
	await letters.arrived({ id }, root);
}

/** Has what was on its way when the server ended arrive, at the plugin's start; what can't waits for people. */
export function serveLetters(host: FacetHost<PiRoamPrincipal>, turns: Turns): void {
	contribute(host, coordinatorPlugin.id("letters-on-their-way"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive((ctx) => {
			const finish = async (root: Root) => {
				const store = await root.get(CoordinatorStore, {});
				const letters = await root.get(LetterStore, {});
				const arrive = async ({ id }: Kept) => {
					// One written since is on its way itself, or there by now.
					const letter = await letters.one({ id }, root);
					if (letter === null || letter.to === "" || letter.text === "") return;
					const { coordinator } = letter;
					// Written while its project was being deleted.
					const own = await coordinatorRow({ store, coordinator }, root);
					if (own === undefined) return void (await letters.drop({ coordinator, id }, root));
					try {
						// Cast: any text finds one or none.
						const there = await ownOf({ store, turns, coordinator: letter.to as CoordinatorId }, root);
						// One that people let go once was sent already.
						await send(own, there, letter, letter.tried === "", root);
					} catch (error) {
						root.abortSignal?.throwIfAborted();
						await letters.waits({ id }, root);
						await tellPeople(own, letter, root);
						reportError("coordinator: a message to another project didn't arrive", error, root);
					}
				};
				const all = await letters.onTheirWay({}, root);
				await Promise.all(all.map((one) => turns.in(`letters:${one.coordinator}`, () => arrive(one))));
			};
			return scoped(runtime.value.host, finish, "sending messages to other projects on", ctx);
		});
		return {};
	});
}

/** Lets a letter go to the coordinator of the workspace `place`, or turns it down (see `CoordinatorKind.decideLetter`). */
export function decideLetter(asked: Acting, opened: WorkspaceId, { id, to, place, name }: DecideLetter): Promise<null> {
	const { coordinator, caller } = asked;
	const act = async (acting: Acting, own: Own, root: Root) => {
		const letters = await root.get(LetterStore, {});
		const letter = await letters.one({ id }, root);
		if (letter?.coordinator !== coordinator || letter.to !== "")
			throw invalid("args", "coordinator: someone decided on that already", {
				message: messages.message("adviceGone"),
			});
		if (to === "deny") {
			await letters.turnedDown({ id }, root);
			return tellDenied(own, letter, letter.tried !== "", root);
		}
		if (place === undefined) throw invalid("args", "coordinator: say to which project it goes");
		if (place === own.place) throw invalid("args", "coordinator: that is this project: name another");
		const target = await coordinatorOf(place, "here", root);
		const there = target && (await ownOf({ ...acting, coordinator: target }, root));
		// Refused for an agent before.
		if (there === undefined || caller.kind !== "person" || !(await may(caller.person, "mark", there, root)))
			throw forbidden("coordinator: you can't write there", { message: messages.message("letterNoPlace") });
		if (letter.tried !== "" && letter.tried !== there.coordinator)
			throw invalid("args", "coordinator: it may have arrived elsewhere: let it go there again, or deny it", {
				message: messages.message("letterElsewhere"),
			});
		// What was picked is what people saw: by now it may be called as another that is meant.
		const called = await nameOf(place, root);
		if (name !== undefined && inOneLine(name) !== called)
			throw invalid("args", "coordinator: that project has another name by now", {
				message: messages.message("letterRenamed"),
			});
		if (to === "always") {
			// Before it goes, but kept after: what didn't arrive allows nothing.
			const links = (await letters.links.of.page({ coordinator }, LINKS_MAX, root)).items;
			if (links.length >= LINKS_MAX && !links.some((link) => link.to === there.coordinator))
				throw invalid("args", `coordinator: ${LINKS_MAX} projects are the most it may write to by itself`, {
					message: messages.message("linksFull", LINKS_MAX),
				});
		}
		await mustHear(there, root);
		await send(own, there, letter, false, root);
		if (to === "always")
			await letters.link({ coordinator, to: there.coordinator, name: called, by: caller.person }, root);
	};
	return inTurn(asked, (acting, root) =>
		asPerson(acting, opened, ONLY_PEOPLE, (own, root) => act(acting, own, root), root),
	);
}

/** Has the coordinator in `own` hear that people turned down a letter, one that `isMaybeThere`. That is decided, whether or not it hears it. */
async function tellDenied(
	own: Own,
	{ id, project, text }: Pick<Letter, "id" | "project" | "text">,
	isMaybeThere: boolean,
	root: Root,
): Promise<void> {
	try {
		if (!(await isHome(own, root))) return;
		const said = { text: deniedText(project, lineOf(text), isMaybeThere), author: authorNamed("Coordinator") };
		await say(own.session, { ...said, requestId: `coordinator:denied:${id}` }, async () => undefined, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		reportError("coordinator: telling that a message was turned down", error, root);
	}
}

/** The Coordinator that lives at `workspace` itself (`here`), or the nearest one there or above (`""`); `undefined`: none, or switched off there. */
async function coordinatorOf(
	workspace: WorkspaceId,
	from: "here" | "",
	root: Root,
): Promise<CoordinatorId | undefined> {
	try {
		const { list } = await root.get(ThingsList, { workspace, kind: CoordinatorKind.name, from });
		const row = (await until(list, () => true, root)).rows.findLast(({ hidden }) => !hidden);
		return row && idOf(CoordinatorKind, row);
	} catch (error) {
		// Archived, or gone.
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	}
}

/** Has what goes to a project wait for people again (see `CoordinatorKind.dropLink`): at once, whatever is on its way. */
export function dropLink(asked: Acting, opened: WorkspaceId, to: string, ctx: Root): Promise<null> {
	const { coordinator } = asked;
	const act = async (_own: Own, root: Root) => {
		// Cast: any text finds one or none; gone already is as well.
		await (await root.get(LetterStore, {})).unlink({ coordinator, to: to as CoordinatorId }, root);
	};
	return asPerson(asked, opened, ONLY_PEOPLE, act, ctx);
}

/**
 * Whether `session` is in another coordinated workspace than this Coordinator's. A network of its own for each, as Roam's
 * Agent to agent makes one, would do more and less: it cuts off the sessions of no project, too, and lets pass who may
 * share a place there.
 */
export function isElsewhere({ host, coordinator }: Acting, session: SessionId, ctx: Root): Promise<boolean> {
	return host().root(async (root) => {
		const nearest = await coordinatorOf(session, "", root);
		return nearest !== undefined && nearest !== coordinator;
	}, ctx);
}
