// What a coordinator writes to another project's (`write`). It waits until an Editor here has read it and lets it go, once
// or from now on (`decideLetter`), and only one who may write in that project themselves: a coordinator reaches nowhere
// its people don't. Each message brings one answer back without asking. Roam's own messages between agents would go
// past that: they stay within the project (`isElsewhere`).

import {
	type Ctx,
	callerKeyOf,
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
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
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
import { LetterStore } from "./letter-store.ts";
import { messages } from "./messages.ts";
import { notify } from "./notify.ts";
import { deniedText, letterText } from "./prompts.ts";
import { authorNamed } from "./reports.ts";
import { isHome, namedAt, type Own, ownOf, placed } from "./standing.ts";
import { type Acting, asCoordinator, asPerson } from "./threads.ts";
import { inOneLine, lineOf, mustBeSeen } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

const ONLY_PEOPLE = "people let a message to another project go";

/** Has a Coordinator's letters written and decided on one after another. */
const inTurn = <T>({ turns, coordinator }: Acting, act: () => Promise<T>) => turns.in(`letters:${coordinator}`, act);

/** Writes to another project's coordinator (see `CoordinatorKind.write`), or answers it. */
export function write(
	acting: Acting,
	{ project, answers, message }: Write,
	ctx: Root,
): Promise<Static<typeof Written>> {
	const { coordinator } = acting;
	const act = async (own: Own, root: Root): Promise<Static<typeof Written>> => {
		mustBeSeen(message, project ?? "");
		if ((project === undefined) === (answers === undefined))
			throw invalid("args", "coordinator: name either the project to write to or the message you answer");
		if (project === undefined) {
			await answer(acting, own, answers!, message, root);
			return { as: "sent" };
		}
		const letters = await root.get(LetterStore, {});
		const letter = { id: uuidv7(), coordinator, project: inOneLine(project), text: message };
		const there = await allowed(acting, letter.project, root);
		if (there !== undefined) {
			await deliver(own, await hearing(there, root), { id: letter.id, text: message, isAnswer: false }, root);
			await letters.put({ ...letter, to: there.coordinator }, root);
			return { as: "sent" };
		}
		if (!(await letters.put({ ...letter, to: "" }, root)))
			throw invalid(
				"args",
				`coordinator: at most ${LETTERS_MAX} messages wait at once: people have to decide on some first.`,
			);
		const text = `Wants to write to "${letter.project}": ${lineOf(message)}`;
		await notify(coordinator, { event: "asks", session: own.session, key: letter.id, text }, root);
		return { as: "waits" };
	};
	return inTurn(acting, () => asCoordinator(acting, act, ctx));
}

/**
 * The coordinator that this one always may write to as `project`: one alone called so now. Who allowed it must still be
 * able to write there themselves; else it is over.
 */
async function allowed(acting: Acting, project: string, root: Root): Promise<Own | undefined> {
	const { coordinator } = acting;
	const letters = await root.get(LetterStore, {});
	const { items } = await letters.links.of.page({ coordinator }, LINKS_MAX, root);
	const named = await Promise.all(
		items.map(async (link) => {
			const there = await ownOf({ ...acting, coordinator: link.to }, root);
			const name = inOneLine((await placed(there.place, root))?.name ?? "");
			// It was given another since.
			if (name !== "" && name !== link.name) await letters.link({ coordinator, ...link, name }, root);
			return { there, name, by: link.by };
		}),
	);
	const [one, ...more] = named.filter(({ name }) => name !== "" && foldName(name) === foldName(project));
	if (one === undefined || more.length > 0) return undefined;
	if (await mayWrite(one.by, one.there, root)) return one.there;
	await letters.unlink({ coordinator, to: one.there.coordinator }, root);
	return undefined;
}

/** Whether `person` may write to the coordinator in `there` themselves: in its workspace, not in one of its threads alone. */
async function mayWrite(person: PersonId, { place, coordinator }: Own, root: Root): Promise<boolean> {
	const callerKey = callerKeyOf({ kind: "person", person });
	const things = await root.get(Things, {});
	const answer = await things.answerOf({ workspace: place, thing: coordinator, callerKey }, root);
	return answer?.ticks.includes("mark") === true;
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
	await deliver(own, there, { id, text, isAnswer: true }, root);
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
	{ id, text, isAnswer }: { readonly id: string; readonly text: string; readonly isAnswer: boolean },
	root: Root,
): Promise<void> {
	const from = inOneLine((await placed(own.place, root))?.name ?? "");
	const said = { text: letterText({ id, from, text, isAnswer }), author: authorNamed(from) };
	const requestId = `coordinator:${isAnswer ? "answer" : "letter"}:${id}`;
	const control = await root.get(SessionControl, { session });
	await control.send({ ...said, requestId, whenBusy: "followUp" }, root);
}

/** Lets a letter go to the coordinator of the workspace `place`, or turns it down (see `CoordinatorKind.decideLetter`). */
export function decideLetter(
	acting: Acting,
	opened: WorkspaceId,
	{ id, to, place }: DecideLetter,
	ctx: Root,
): Promise<null> {
	const { coordinator, caller } = acting;
	const act = async (own: Own, root: Root) => {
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
		if (there === undefined || caller.kind !== "person" || !(await mayWrite(caller.person, there, root)))
			throw forbidden("coordinator: you can't write there", { message: messages.message("letterNoPlace") });
		await hearing(there, root);
		if (to === "always") {
			const name = inOneLine((await placed(place, root))?.name ?? letter.project);
			if (!(await letters.link({ coordinator, to: there.coordinator, name, by: caller.person }, root)))
				throw invalid("args", `coordinator: ${LINKS_MAX} projects are the most it may write to by itself`, {
					message: messages.message("linksFull", LINKS_MAX),
				});
		}
		await deliver(own, there, { id, text: letter.text, isAnswer: false }, root);
		await letters.sent({ id, to: there.coordinator }, root);
	};
	return inTurn(acting, () => asPerson(acting, opened, ONLY_PEOPLE, act, ctx));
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
export function dropLink(acting: Acting, opened: WorkspaceId, to: string, ctx: Root): Promise<null> {
	const { coordinator } = acting;
	const act = async (_own: Own, root: Root) => {
		// Cast: any text finds one or none; gone already is as well.
		await (await root.get(LetterStore, {})).unlink({ coordinator, to: to as CoordinatorId }, root);
	};
	return inTurn(acting, () => asPerson(acting, opened, ONLY_PEOPLE, act, ctx));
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
