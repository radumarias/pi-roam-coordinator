// How the plugin's loops work: in a scope of its own each time (`scoped`), and for each Coordinator beside the others
// (`Beside`).

import { type Context, type Ctx, type Host, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";

import type { Bell } from "./bell.ts";

type Root = Ctx<PiRoamPrincipal>;

/**
 * Does `act` as the server in a scope of its own, as what it reaches would keep sessions' workers up; ends when that has
 * ended. The scope itself ends at once with the plugin's version, what runs in it a little later: a loop that waited for
 * the scope alone would leave its work beside the next version's. A failure is reported as one of `what`.
 */
export async function scoped(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	act: (root: Root) => Promise<void>,
	what: string,
	ctx: Context,
): Promise<void> {
	let running: Promise<void> | undefined;
	try {
		await host.root((root) => {
			running = act(root);
			return running;
		}, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted !== true) reportError(`coordinator: ${what}`, error, ctx);
	}
	await running?.catch(() => {});
}

/** Does what it is given as soon as fewer than `most` are under way, in the order it came. */
export function atMost(most: number): <T>(act: () => Promise<T>) => Promise<T> {
	const waits: (() => void)[] = [];
	let now = 0;
	return async (act) => {
		if (now >= most) await new Promise<void>((go) => waits.push(go));
		else now++;
		try {
			return await act();
		} finally {
			// Its place goes to the next.
			const next = waits.shift();
			if (next === undefined) now--;
			else next();
		}
	};
}

/**
 * What a loop does for each Coordinator, beside each other, one thing at a time each: one that takes its time holds up
 * its own alone. Rung for meanwhile, `bell` is rung again once it is done.
 */
export class Beside {
	readonly #under = new Map<string, { again: boolean; readonly done: Promise<void> }>();
	readonly #bell: Bell;

	constructor(bell: Bell) {
		this.#bell = bell;
	}

	/** Does `act` for `id` unless something is under way there; `rung`: the loop looked since it was rung. */
	start(id: string, rung: boolean, act: () => Promise<void>): void {
		const one = this.#under.get(id);
		if (one !== undefined) {
			one.again ||= rung;
			return;
		}
		const done = async () => {
			// After it is noted below.
			await null;
			await act();
			const again = this.#under.get(id)?.again;
			this.#under.delete(id);
			if (again === true) this.#bell.ring();
		};
		this.#under.set(id, { again: false, done: done() });
	}

	/** Ends with all under way. The plugin's next version begins once a loop ends: beside it, it would do the same again. */
	async ended(): Promise<void> {
		await Promise.allSettled([...this.#under.values()].map(({ done }) => done));
	}
}
