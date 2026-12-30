// Pauses all work of a Coordinator and has it go on (`setPaused`). While it is paused there is room for nothing
// (`hasRoom` in `room.ts`), so whatever the coordinator gives, and what is news at a pull request, waits in the queue;
// the threads at work are stopped, and told to go on afterwards, before all else that waits. People still talk to the
// coordinator, and a thread they write in themselves answers them.

import { type Ctx, epochNow, forbidden, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { PauseStore } from "./pause-store.ts";
import { giving, toHear } from "./room.ts";
import { ownOf, standing } from "./standing.ts";
import { type Acting, halt } from "./threads.ts";

/** What a thread that the pause stopped hears once work goes on. */
const GO_ON =
	"All work here was paused, which stopped you, and goes on now. See what is done already, then go on where you were.";

/** Pauses all work, or has it go on: a person's to say. Asked again, it stops what began since. */
export function setPaused(acting: Acting, isPaused: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	if (acting.caller.kind !== "person") throw forbidden("coordinator: a person pauses work and has it go on");
	return acting.host().root(async (root) => {
		await (isPaused ? paused(acting, root) : goesOn(acting, root));
		return null;
	}, ctx);
}

async function paused(acting: Acting, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const { coordinator } = acting;
	const pauses = await root.get(PauseStore, {});
	// In turn with what is being given: that is at work by then, and nothing is given after.
	const { threads, working } = await giving(acting, async () => {
		await pauses.pause({ coordinator, at: epochNow() }, root);
		return standing(acting, await ownOf(acting, root), root);
	});
	await Promise.all(
		threads.map(async ({ session }) => {
			if (working.has(session) && (await halt(acting, session, root)))
				await pauses.stopped({ coordinator, session }, root);
		}),
	);
}

async function goesOn(acting: Acting, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const { coordinator, queue, next } = acting;
	const pauses = await root.get(PauseStore, {});
	await giving(acting, async () => {
		const { threads, rows } = await standing(acting, await ownOf(acting, root), root);
		const isHere = new Set(threads.map(({ session }) => session));
		for (const thread of (await pauses.sessions({ coordinator }, root)).reverse()) {
			if (!isHere.has(thread) || rows.get(thread)?.resolved === true) continue;
			const added = { id: crypto.randomUUID().slice(0, 8), coordinator, thread, ...toHear(GO_ON) };
			await queue.first({ id: await queue.add(added, root), coordinator }, root);
		}
		await pauses.resume({ coordinator }, root);
	});
	next.ring();
}
