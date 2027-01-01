// What a coordinated workspace remembers, as its people and agents use it on the server (`memory-store.ts`). A person
// needs Configure to change it, which the Coordinator's ticks see to; among the agents the coordinator's and those of
// the threads may, but not a session made Private: nothing of that is to reach the others.
//
// The agent of a thread shared by itself reads and changes them too, also for its guests, as the README warns: agents run
// as the computer's user, so refusing it here would keep nothing from who can have that agent do something.

import { type Ctx, forbidden, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { MEMORY_MAX, type MemoryChange, type MemoryNote, type MemoryRead } from "./contract.ts";
import { type Kept, MemoryStore } from "./memory-store.ts";
import { messages } from "./messages.ts";
import { ownOf, placed } from "./standing.ts";
import type { Acting } from "./threads.ts";
import { toolName } from "./tool-names.ts";
import { inOneLine } from "./words.ts";

/** Note `name` whole. */
export function recall(acting: Acting, name: string, ctx: Ctx<PiRoamPrincipal>): Promise<MemoryNote> {
	const { coordinator } = acting;
	return acting.host().root(async (root) => {
		const { notes } = await root.get(MemoryStore, {});
		const note = (await notes.one.page({ coordinator, name }, 1, root)).items[0];
		if (note === undefined) throw none(name);
		return note;
	}, ctx);
}

/** Keeps a note (see `CoordinatorKind.remember`). */
export function remember(acting: Acting, note: MemoryChange, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { coordinator } = acting;
	return acting.host().root(async (root) => {
		const by = await keeper(acting, root);
		const store = await root.get(MemoryStore, {});
		const kept = await store.keep({ coordinator, ...note, by }, root);
		if (kept !== "kept") throw refused(kept, note.name);
		return null;
	}, ctx);
}

/** Drops a note (see `CoordinatorKind.forget`). */
export function forget(acting: Acting, note: MemoryRead, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { coordinator } = acting;
	return acting.host().root(async (root) => {
		await keeper(acting, root);
		const dropped = await (await root.get(MemoryStore, {})).drop({ coordinator, ...note }, root);
		if (dropped === "gone") throw none(note.name);
		if (dropped === "changed") throw changed(note.name);
		return null;
	}, ctx);
}

/** Who changes a note; refused for a session that is neither the coordinator's nor a thread others see. */
async function keeper(acting: Acting, root: Ctx<PiRoamPrincipal>): Promise<MemoryNote["by"]> {
	const { caller } = acting;
	if (caller.kind !== "agent") return "person";
	const own = await ownOf(acting, root);
	const at = await placed(caller.session, root);
	if (at?.parent !== own.place) throw forbidden("coordinator: only the coordinator and its threads keep notes here");
	if (at.private)
		throw forbidden("coordinator: this session is Private: nothing of it goes into the workspace's notes");
	return caller.session === own.session ? "coordinator" : "thread";
}

const none = (name: string) =>
	invalid("args", `coordinator: there is no note named "${inOneLine(name)}"`, {
		message: messages.message("memoryGone"),
	});

const changed = (name: string) =>
	invalid(
		"args",
		`coordinator: note "${inOneLine(name)}" was changed meanwhile: ${toolName("recall")} it and give its \`version\``,
		{ message: messages.message("memoryChanged") },
	);

/** Why a note wasn't kept. */
function refused(why: Exclude<Kept, "kept">, name: string) {
	switch (why) {
		case "blank":
			return invalid("args", "coordinator: a note needs a name, a summary and a text");
		case "there":
			return invalid(
				"args",
				`coordinator: there is a note named "${inOneLine(name)}" already: to change it, ${toolName("recall")} it and give its \`version\` back with the whole new text`,
				{ message: messages.message("memoryThere") },
			);
		case "changed":
			return changed(name);
		case "gone":
			return invalid(
				"args",
				`coordinator: note "${inOneLine(name)}" was dropped meanwhile: keep it without \`version\` if it still holds`,
				{ message: messages.message("memoryDropped") },
			);
		case "full":
			return invalid(
				"args",
				`coordinator: ${MEMORY_MAX} notes are kept, the most there may be: drop or join some first`,
				{ message: messages.message("memoryFull", MEMORY_MAX) },
			);
	}
}
