// Pauses all work of a Coordinator and has it go on (`setPaused`). While it is paused there is room for nothing
// (`hasRoom` in `room.ts`), so whatever the coordinator gives, and what is news at a pull request, waits in the queue.
// The threads at work are stopped, and that they are to go on waits there before all else: who takes that out, or stops
// the thread, has it stay stopped. People still talk to the coordinator, and a thread they write in themselves answers.

import { type Ctx, forbidden, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { PauseStore } from "./pause-store.ts";
import { enqueue, giving, toHear } from "./room.ts";
import { ownOf, standing } from "./standing.ts";
import { type Acting, halt } from "./threads.ts";

/** What a thread that the pause stopped hears once work goes on. */
const GO_ON =
	"All work here was paused, which stopped you, and goes on now. See what is done already, then go on where you were.";

/** Pauses all work, or has it go on: a person's to say. Asked again, it stops what began since. */
export function setPaused(acting: Acting, isPaused: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<null> {
	const { caller, coordinator, next } = acting;
	if (caller.kind !== "person") throw forbidden("coordinator: a person pauses work and has it go on");
	return acting.host().root(async (root) => {
		if (isPaused) await pause(acting, root);
		else await (await root.get(PauseStore, {})).clear({ coordinator }, root);
		next.ring();
		return null;
	}, ctx);
}

async function pause(acting: Acting, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const { coordinator, queue } = acting;
	const pauses = await root.get(PauseStore, {});
	// In turn with what is being given: that is at work by then, and nothing is given after.
	const { threads, working } = await giving(acting, async () => {
		await pauses.pause({ coordinator }, root);
		return standing(acting, await ownOf(acting, root), root);
	});
	const atWork = threads.map(({ session }) => session).filter((session) => working.has(session));
	const isStopped = await Promise.all(atWork.map((session) => halt(acting, session, root)));
	// Each goes before the last.
	for (const thread of atWork.filter((_session, at) => isStopped[at]).reverse())
		await queue.first({ id: await enqueue(acting, thread, toHear(GO_ON), root), coordinator }, root);
}
