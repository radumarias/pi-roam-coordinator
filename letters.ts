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
import { notify } from "./notify.ts";
import { toItsEnd } from "./pausing.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { deniedText, letterText } from "./prompts.ts";
import { authorNamed } from "./reports.ts";
import { scoped } from "./scope.ts";
import { isHome, namedAt, type Own, ownOf, placed } from "./standing.ts";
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
			await hearing(there, root);
			await letters.put({ ...letter, to: there.coordinator }, root);
			try {
				await send(own, there, letter, root);
			} catch (error) {
				await letters.drop({ coordinator, id: letter.id }, root);
				throw error;
			}
			return { as: "sent" };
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

/** Has people be told that a letter waits for them; it does, whether or not they are. */
async function tellPeople({ coordinator, session }: Own, { id, project, text }: Letter, root: Root): Promise<void> {
	try {
		const news = {
			event: "asks",
			session,
			key: id,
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
	const all = (await store.coordinators.all.page({}, 1_000, root)).items;
	const still = named.map(async ({ to, name, by }) => {
		const there = all.find((one) => one.coordinator === to);
		const own = there && (await ownOf({ ...acting, coordinator: to }, root));
		const isStill =
			own !== undefined &&
			(await nameOf(own.place, root)) === name &&
			(await may(by, "mark", own, root)) &&
			(await may(by, "configure", here, root));
		if (isStill) return own;
		await letters.unlink({ coordinator, to }, root);
		return undefined;
	});
	const [one, ...more] = (await Promise.all(still)).filter((own) => own !== undefined);
	if (one === undefined || more.length > 0) return undefined;
	// Another one called so may be meant.
	const others = all.filter((other) => other.coordinator !== one.coordinator && other.coordinator !== coordinator);
	const names = await Promise.all(others.map(({ place }) => nameOf(place, root)));
	return names.some((name) => isCalled(name, project)) ? undefined : one;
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
	if (letter?.to !== acting.coordinator)
		throw invalid(
			"args",
			`coordinator: message "${id}" can't be answered: it was, or never came here. Write to its project.`,
		);
	const { coordinator } = letter;
	const there = await hearing(await ownOf({ ...acting, coordinator }, root), root);
	await deliver(own, there, { id, text, line: letter.line, isAnswer: true }, root);
	await letters.drop({ coordinator, id }, root);
}

/** The coordinator in `there`, refused where it hears nobody now. */
async function hearing(there: Own, root: Root): Promise<Own> {
	if (there.session === "" || (await namedAt(there, there.session, root)) === undefined)
		throw forbidden("coordinator: the one there hears nobody now: its session is Private, or not in its place", {
			message: messages.message("letterAway"),
		});
	return there;
}

/** Has the coordinator in `there` hear letter `id` of the one in `own`, or its answer to that. Sent again, it is heard once. */
async function deliver(
	own: Own,
	{ session }: Own,
	letter: Pick<Letter, "id" | "text"> & { readonly line: string; readonly isAnswer: boolean },
	root: Root,
): Promise<void> {
	const { id, isAnswer } = letter;
	const from = await nameOf(own.place, root);
	const said = { text: letterText({ ...letter, from }), author: authorNamed(from) };
	const requestId = `coordinator:${isAnswer ? "answer" : "letter"}:${id}`;
	const signal = AbortSignal.timeout(ARRIVES_MS);
	const late = new Promise<never>((_, reject) => {
		signal.addEventListener("abort", () =>
			reject(
				invalid("args", "coordinator: the one there didn't take it: its session doesn't start", {
					message: messages.message("letterLate"),
				}),
			),
		);
	});
	const arrives = async () => {
		const control = await root.get(SessionControl, { session });
		await control.send({ ...said, requestId, whenBusy: "followUp" }, withAbortSignal(signal, root));
	};
	await Promise.race([arrives(), late]);
}

/** Has `letter`, kept as one on its way to the coordinator in `there`, arrive. */
async function send(own: Own, there: Own, { id, text }: Pick<Letter, "id" | "text">, root: Root): Promise<void> {
	await deliver(own, there, { id, text, line: "", isAnswer: false }, root);
	await (await root.get(LetterStore, {})).arrived({ id }, root);
}

/** Has what was on its way when the server ended arrive, at the plugin's start; what can't waits for people. */
export function serveLetters(host: FacetHost<PiRoamPrincipal>, turns: Turns): void {
	contribute(host, coordinatorPlugin.id("letters-on-their-way"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive((ctx) => {
			const finish = async (root: Root) => {
				const store = await root.get(CoordinatorStore, {});
				const letters = await root.get(LetterStore, {});
				const arrive = async ({ id, coordinator, to }: Kept) => {
					// One written since is on its way itself, or there by now.
					const letter = await letters.one({ id }, root);
					if (letter === null || letter.to === "" || letter.text === "") return;
					try {
						const own = await ownOf({ store, turns, coordinator }, root);
						// Cast: any text finds one or none.
						const there = await ownOf({ store, turns, coordinator: to as CoordinatorId }, root);
						await send(own, await hearing(there, root), letter, root);
					} catch (error) {
						root.abortSignal?.throwIfAborted();
						await letters.goes({ id, to: "" }, root);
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
export function decideLetter(asked: Acting, opened: WorkspaceId, { id, to, place }: DecideLetter): Promise<null> {
	const { coordinator, caller } = asked;
	const act = async (acting: Acting, own: Own, root: Root) => {
		const letters = await root.get(LetterStore, {});
		const letter = await letters.one({ id }, root);
		if (letter?.coordinator !== coordinator || letter.to !== "")
			throw invalid("args", "coordinator: someone decided on that already", {
				message: messages.message("adviceGone"),
			});
		if (to === "deny") {
			await letters.drop({ coordinator, id }, root);
			return tellDenied(own, letter, root);
		}
		if (place === undefined) throw invalid("args", "coordinator: say to which project it goes");
		if (place === own.place) throw invalid("args", "coordinator: that is this project: name another");
		const target = await coordinatorOf(place, "here", root);
		const there = target && (await ownOf({ ...acting, coordinator: target }, root));
		// Refused for an agent before.
		if (there === undefined || caller.kind !== "person" || !(await may(caller.person, "mark", there, root)))
			throw forbidden("coordinator: you can't write there", { message: messages.message("letterNoPlace") });
		await hearing(there, root);
		// Before it goes, but kept after: what didn't arrive allows nothing.
		const links = (await letters.links.of.page({ coordinator }, LINKS_MAX, root)).items;
		if (to === "always" && links.length >= LINKS_MAX && !links.some((link) => link.to === there.coordinator))
			throw invalid("args", `coordinator: ${LINKS_MAX} projects are the most it may write to by itself`, {
				message: messages.message("linksFull", LINKS_MAX),
			});
		// Known before it goes: what is there can't be turned down, nor go elsewhere, though the server ends between.
		await letters.goes({ id, to: there.coordinator }, root);
		try {
			await send(own, there, letter, root);
		} catch (error) {
			await letters.goes({ id, to: "" }, root);
			throw error;
		}
		if (to === "always") {
			const name = await nameOf(place, root);
			await letters.link({ coordinator, to: there.coordinator, name, by: caller.person }, root);
		}
	};
	return inTurn(asked, (acting, root) =>
		asPerson(acting, opened, ONLY_PEOPLE, (own, root) => act(acting, own, root), root),
	);
}

/** Has the coordinator in `own` hear that people turned its `letter` down. That is decided, whether or not it hears it. */
async function tellDenied(own: Own, { id, project, text }: Letter, root: Root): Promise<void> {
	try {
		if (!(await isHome(own, root))) return;
		const said = { text: deniedText(project, lineOf(text)), author: authorNamed("Coordinator") };
		const control = await root.get(SessionControl, { session: own.session });
		await control.send({ ...said, requestId: `coordinator:denied:${id}`, whenBusy: "followUp" }, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		reportError("coordinator: telling that a message was turned down", error, root);
	}
}

/** The Coordinator that lives at `workspace` itself (`here`), or the nearest one there or above (`""`); `undefined`: none. */
async function coordinatorOf(
	workspace: WorkspaceId,
	from: "here" | "",
	root: Root,
): Promise<CoordinatorId | undefined> {
	try {
		const { list } = await root.get(ThingsList, { workspace, kind: CoordinatorKind.name, from });
		const row = (await until(list, () => true, root)).rows.at(-1);
		return row && idOf(CoordinatorKind, row);
	} catch (error) {
		// Archived, or gone.
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	}
}

/** Has what goes to a project wait for people again (see `CoordinatorKind.dropLink`). */
export function dropLink(asked: Acting, opened: WorkspaceId, to: string): Promise<null> {
	const { coordinator } = asked;
	const act = async (_own: Own, root: Root) => {
		// Cast: any text finds one or none; gone already is as well.
		await (await root.get(LetterStore, {})).unlink({ coordinator, to: to as CoordinatorId }, root);
	};
	return inTurn(asked, (acting, root) => asPerson(acting, opened, ONLY_PEOPLE, act, root));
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
