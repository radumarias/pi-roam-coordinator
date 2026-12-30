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
	type SessionId,
	type Static,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	type CoordinatorId,
	CoordinatorKind,
	type DecideLetter,
	LETTERS_MAX,
	LINKS_MAX,
	type Write,
	type Written,
} from "./contract.ts";
import { type KeptLink, LetterStore } from "./letter-store.ts";
import { messages } from "./messages.ts";
import { notify } from "./notify.ts";
import { deniedText, letterText } from "./prompts.ts";
import { authorNamed } from "./reports.ts";
import { type Own, ownOf, placed } from "./standing.ts";
import { type Acting, asCoordinator, asPerson } from "./threads.ts";
import { inOneLine, isSeen, lineOf } from "./words.ts";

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
	return inTurn(acting, () =>
		asCoordinator(
			acting,
			async (own, root) => {
				if (!isSeen(message) || !isSeen(project ?? ""))
					throw invalid(
						"args",
						"coordinator: people can't see all of that: leave out characters that show nothing and long gaps",
					);
				if ((project === undefined) === (answers === undefined))
					throw invalid("args", "coordinator: name either the project to write to or the message you answer");
				if (project === undefined) {
					await answer(acting, own, answers!, message, root);
					return { as: "sent" };
				}
				const letters = await root.get(LetterStore, {});
				const letter = { coordinator, project: inOneLine(project), text: message };
				const link = await standingLink(acting, letter.project, root);
				const id = await letters.put({ ...letter, to: link?.to ?? "" }, root);
				if (id === null)
					throw invalid(
						"args",
						`coordinator: at most ${LETTERS_MAX} messages wait at once: people have to decide on some first.`,
					);
				if (link === undefined) {
					const text = `Wants to write to "${letter.project}": ${lineOf(message)}`;
					await notify(coordinator, { event: "asks", session: own.session, key: id, text }, root);
					return { as: "waits" };
				}
				try {
					await deliver(acting, own, link.to, { id, text: message, isAnswer: false }, root);
				} catch (error) {
					await letters.drop({ coordinator, id }, root);
					throw error;
				}
				return { as: "sent" };
			},
			ctx,
		),
	);
}

/**
 * Whom the coordinator always may write to as `project`: one alone called so. Who allowed it must still be able to write
 * there themselves; else it is over.
 */
async function standingLink(acting: Acting, project: string, root: Root): Promise<KeptLink | undefined> {
	const { coordinator } = acting;
	const letters = await root.get(LetterStore, {});
	const { items } = await letters.links.of.page({ coordinator }, LINKS_MAX, root);
	const [link, ...more] = items.filter(({ name }) => foldName(name) === foldName(project));
	if (link === undefined || more.length > 0) return undefined;
	if (await mayWrite(acting, link.by, link.to, root)) return link;
	await letters.unlink({ coordinator, to: link.to }, root);
	return undefined;
}

/** Whether `person` may write to the coordinator `to` themselves: in its workspace, not in one of its threads alone. */
async function mayWrite(acting: Acting, person: PersonId, to: CoordinatorId, root: Root): Promise<boolean> {
	const { place } = await ownOf({ ...acting, coordinator: to }, root);
	const callerKey = callerKeyOf({ kind: "person", person });
	const answer = await (await root.get(Things, {})).answerOf({ workspace: place, thing: to, callerKey }, root);
	return answer?.ticks.includes("mark") === true;
}

/** Answers the letter `id`, once: the one it went to answers the one it came from. */
async function answer(acting: Acting, own: Own, id: string, text: string, root: Root): Promise<void> {
	const letters = await root.get(LetterStore, {});
	const letter = await letters.one({ id }, root);
	if (letter === null || letter.to !== acting.coordinator || letter.answered)
		throw invalid(
			"args",
			`coordinator: message "${id}" can't be answered: it was, or never came here. Write to its project.`,
		);
	await deliver(acting, own, letter.coordinator, { id, text, isAnswer: true }, root);
	await letters.answered({ id }, root);
}

/** Has the coordinator `to` hear letter `id` of the one in `own`, or its answer to that. Sent again, it is heard once. */
async function deliver(
	acting: Acting,
	own: Own,
	to: CoordinatorId,
	{ id, text, isAnswer }: { readonly id: string; readonly text: string; readonly isAnswer: boolean },
	root: Root,
): Promise<void> {
	const { place, session } = await ownOf({ ...acting, coordinator: to }, root);
	const at = session === "" ? undefined : await placed(session, root);
	if (at?.parent !== place || at.private)
		throw forbidden(
			"coordinator: the coordinator there hears nobody now: its session is Private, or not in its place",
			{
				message: messages.message("letterAway"),
			},
		);
	const from = inOneLine((await placed(own.place, root))?.name ?? "");
	const control = await root.get(SessionControl, { session });
	await control.send(
		{
			text: letterText({ id, from, text, isAnswer }),
			author: authorNamed(from),
			requestId: `coordinator:${isAnswer ? "answer" : "letter"}:${id}`,
			whenBusy: "followUp",
		},
		root,
	);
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
		if (letter === null || letter.coordinator !== coordinator || letter.to !== "")
			throw invalid("args", "coordinator: someone decided on that already", {
				message: messages.message("letterGone"),
			});
		const { project, text } = letter;
		if (to === "deny") {
			await letters.drop({ coordinator, id }, root);
			const control = await root.get(SessionControl, { session: own.session });
			const said = { text: deniedText(project, lineOf(text)), author: authorNamed("Coordinator") };
			await control.send({ ...said, requestId: `coordinator:denied:${id}`, whenBusy: "followUp" }, root);
			return;
		}
		if (place === undefined) throw invalid("args", "coordinator: say to which project it goes");
		if (place === own.place)
			throw invalid("args", "coordinator: that is this project: name another", {
				message: messages.message("letterSelf"),
			});
		const target = await coordinatorAt(place, root);
		// Refused for an agent before.
		if (target === undefined || caller.kind !== "person" || !(await mayWrite(acting, caller.person, target, root)))
			throw forbidden("coordinator: you can't write there", { message: messages.message("letterNoPlace") });
		if (to === "always") {
			const name = inOneLine((await placed(place, root))?.name ?? project);
			if (!(await letters.link({ coordinator, to: target, name, by: caller.person }, root)))
				throw invalid("args", `coordinator: ${LINKS_MAX} projects are the most it may write to by itself`, {
					message: messages.message("linksFull", LINKS_MAX),
				});
		}
		await deliver(acting, own, target, { id, text, isAnswer: false }, root);
		await letters.sent({ id, to: target }, root);
	};
	return inTurn(acting, () => asPerson(acting, opened, ONLY_PEOPLE, act, ctx));
}

/** The Coordinator that lives at `place` itself; `undefined` where there is none. */
async function coordinatorAt(place: WorkspaceId, root: Root): Promise<CoordinatorId | undefined> {
	try {
		const things = await root.get(ThingsList, { workspace: place, kind: CoordinatorKind.name, from: "here" });
		const [row] = (await until(things.list, () => true, root)).rows;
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

/** Whether `session` is in another coordinated workspace than this Coordinator's: the nearest one's above it is not this. */
export function isElsewhere({ host, coordinator }: Acting, session: SessionId, ctx: Root): Promise<boolean> {
	return host().root(async (root) => {
		try {
			const things = await root.get(ThingsList, { workspace: session, kind: CoordinatorKind.name, from: "" });
			const nearest = (await until(things.list, () => true, root)).rows.at(-1);
			return nearest !== undefined && idOf(CoordinatorKind, nearest) !== coordinator;
		} catch (error) {
			// None that is there: Roam says so itself.
			if (isChordError(error, "forbidden")) return false;
			throw error;
		}
	}, ctx);
}
