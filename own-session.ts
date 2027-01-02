// The coordinator's own session: an ordinary session in the workspace, made by the plugin right after its Coordinator,
// and made anew when someone deletes it for good (in the Archive it stays the coordinator's, and comes back with it).

import {
	type Ctx,
	epochNow,
	isChordError,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sessionOf,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import type { SessionRemovedStep } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { giveOwnModel, ownModel } from "./beginning.ts";
import { CoordinatedWorkspace } from "./contract.ts";
import { MAKER } from "./maker.ts";
import { type Known, type Own, ownOf, placed } from "./standing.ts";
import { CoordinatorStore } from "./store.ts";
import type { Turns } from "./turns.ts";

/** The coordinator's session's name; people rename it as any session. */
const SESSION_NAME = "Coordinator";

/**
 * Sees to it that a Coordinator has its session: makes it where there is none yet and where it was deleted for good, also
 * while the plugin was off. One without a model gets one. One that is archived or was moved elsewhere is only away: its
 * reports wait for it.
 */
export async function keepOwnSession(known: Known, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { store, coordinator, turns } = known;
	await turns.in(`own:${coordinator}`, async () => {
		const row = await ownOf(known, ctx);
		if (row.session !== "") {
			const at = await placed(row.session, ctx);
			if (at !== undefined) {
				if (at.parent === row.place) await modelGiven(row, row.session, ctx);
				return;
			}
			// Left out of the answer: removed for good.
			if ((await (await ctx.get(Things, {})).archivedOf({ workspaces: [row.session] }, ctx)).length > 0) return;
		}
		// Set before the make: one that stopped before recording its session finds that session again.
		const earlier = row.making ? await unrecorded(row, ctx) : undefined;
		await store.set({ coordinator, session: "", making: true }, ctx);
		const session = earlier ?? (await made(row.place, ctx));
		await store.set({ coordinator, session, making: false }, ctx);
		const facts = { row: row.place, touchedAt: epochNow(), summary: { session } };
		await setRowFacts(await ctx.get(Things, {}), CoordinatedWorkspace, facts, ctx);
	});
}

/** Gives the session of `own` a model where it has none; one that can't be given stops nothing else. */
async function modelGiven({ place }: Own, session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	try {
		await giveOwnModel(place, session, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted === true) throw error;
		// Not for this session: a person can choose one under its chat.
		if (!isChordError(error, "forbidden")) reportError("coordinator: its model", error, ctx);
	}
}

/** Says that something was said or done in the coordinated workspace `place`: lists show when. */
export async function touched(place: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	await setRowFacts(await ctx.get(Things, {}), CoordinatedWorkspace, { row: place, touchedAt: epochNow() }, ctx);
}

/** A session removed for good: what was kept of it as a thread goes, and a coordinator that lost its own gets another. */
export function ownSessionRemoved(turns: Turns): SessionRemovedStep {
	return async (session, ctx) => {
		const store = await ctx.get(CoordinatorStore, {});
		const lost = (await store.coordinators.ofSession.page({ session }, 10, ctx)).items;
		await store.forget({ session }, ctx);
		// Gone with its workspace: nothing to make another in.
		for (const { coordinator, place } of lost)
			if ((await placed(place, ctx)) !== undefined) await keepOwnSession({ store, coordinator, turns }, ctx);
	};
}

/** A new session for the coordinator at `workspace`: shared, so everyone in the workspace talks to it, and nobody's own. */
async function made(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(Things, {});
	// Nobody chooses one as they make it: with none set, it couldn't answer.
	const model = await ownModel(workspace, ctx);
	const args = { workspace, name: SESSION_NAME, input: { shared: true, model }, by: MAKER };
	return sessionOf((await makeWorkspace(things, SessionWorkspace, args, ctx)).workspace);
}

/** The session an earlier make left at its place without recording it, if there is one. */
async function unrecorded({ place, session: lost }: Own, ctx: Ctx<PiRoamPrincipal>) {
	const children = await (await ctx.get(Workspace, { workspace: place })).children.watch(ctx);
	const row = children.value.rows.find(
		({ kind, name, workspace }) => kind === SessionWorkspace.name && name === SESSION_NAME && workspace !== lost,
	);
	await children.stop();
	return row === undefined ? undefined : sessionOf(row.workspace);
}
