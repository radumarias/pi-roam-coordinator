// What a coordinated workspace remembers, as its people and agents use it on the server (`memory-store.ts`). A person
// needs Configure to change it, which the Coordinator's ticks see to; among the agents the coordinator's and those of
// the threads may, but not a session made Private: nothing of that is to reach the others.

import { type Ctx, forbidden, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { MEMORY_MAX, type MemoryChange, type MemoryNote } from "./contract.ts";
import { type Kept, MemoryStore, nameOf } from "./memory-store.ts";
import { messages } from "./messages.ts";
import { isHome, ownOf, placed } from "./standing.ts";
import type { Acting } from "./threads.ts";
import { toolName } from "./tool-names.ts";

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
export function remember(acting: Acting, { version, ...note }: MemoryChange, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { coordinator } = acting;
	return acting.host().root(async (root) => {
		const by = await keeper(acting, root);
		if (Object.values(note).some((text) => text.trim() === ""))
			throw invalid("args", "coordinator: a note needs a name, a summary and a text");
		const store = await root.get(MemoryStore, {});
		const over = version === undefined ? {} : { over: version };
		const kept = await store.keep({ coordinator, ...note, by, ...over }, root);
		if (kept !== "kept") throw refused(kept, note.name);
		return null;
	}, ctx);
}

/** Drops note `name`. */
export function forget(acting: Acting, name: string, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { coordinator } = acting;
	return acting.host().root(async (root) => {
		await keeper(acting, root);
		if (!(await (await root.get(MemoryStore, {})).drop({ coordinator, name }, root))) throw none(name);
		return null;
	}, ctx);
}

/** Who changes a note; refused for a session that is neither the coordinator's nor a thread others see. */
async function keeper(acting: Acting, root: Ctx<PiRoamPrincipal>): Promise<MemoryNote["by"]> {
	const { caller } = acting;
	if (caller.kind !== "agent") return "person";
	const own = await ownOf(acting, root);
	if (caller.session === own.session && (await isHome(own, root))) return "coordinator";
	const at = await placed(caller.session, root);
	if (caller.session === own.session || at?.parent !== own.place)
		throw forbidden("coordinator: only the coordinator and its threads keep notes here");
	if (at.private)
		throw forbidden("coordinator: this session is Private: nothing of it goes into the workspace's notes");
	return "thread";
}

const none = (name: string) =>
	invalid("args", `coordinator: there is no note named "${nameOf(name)}"`, {
		message: messages.message("memoryGone"),
	});

/** Why a note wasn't kept. */
function refused(why: Exclude<Kept, "kept">, name: string) {
	const again = `${toolName("recall")} it and give its \`version\` back with the whole new text`;
	switch (why) {
		case "there":
			return invalid(
				"args",
				`coordinator: there is a note named "${nameOf(name)}" already: to change it, ${again}`,
				{ message: messages.message("memoryThere") },
			);
		case "changed":
			return invalid("args", `coordinator: note "${nameOf(name)}" was changed or dropped meanwhile: ${again}`, {
				message: messages.message("memoryChanged"),
			});
		case "full":
			return invalid(
				"args",
				`coordinator: ${MEMORY_MAX} notes are kept, the most there may be: drop or join some first`,
				{ message: messages.message("memoryFull", MEMORY_MAX) },
			);
	}
}
