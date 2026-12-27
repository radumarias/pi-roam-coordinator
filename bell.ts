// A bell (`Bell`): whoever waits at it goes on when it is rung, or when their time is up. A ring while nobody waits is
// kept for the next one who does, so nothing asked for in between is overlooked.

import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";

/** A bell for one who waits (see the file's head). */
export class Bell {
	#rung = false;
	#wake: (() => void) | undefined;

	/** Has whoever waits, or waits next, go on. */
	ring(): void {
		this.#rung = true;
		this.#wake?.();
	}

	/** Waits for a ring, at most `ms`, and says whether it was rung; rejects once `ctx` is aborted. */
	async wait(ms: number, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
		const signal = ctx.abortSignal;
		signal?.throwIfAborted();
		if (!this.#rung) {
			const { promise, resolve } = Promise.withResolvers<void>();
			const timer = setTimeout(resolve, ms);
			this.#wake = resolve;
			const ended = () => resolve();
			signal?.addEventListener("abort", ended, { once: true });
			await promise;
			signal?.removeEventListener("abort", ended);
			clearTimeout(timer);
			this.#wake = undefined;
		}
		const rung = this.#rung;
		this.#rung = false;
		signal?.throwIfAborted();
		return rung;
	}
}
