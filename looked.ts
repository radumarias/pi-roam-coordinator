// Whether people look at Pi now, in any of this browser's tabs (`isLookedAt`): the one they look at holds a lock the
// others see (`useLookedAt`).

import { useEffect } from "react";
import { coordinatorPlugin } from "./plugin.ts";

const LOCK = coordinatorPlugin.id("looked-at");

const isHere = () => !document.hidden && document.hasFocus();

/** Has the browser's other tabs know while this one is looked at. */
export function useLookedAt(): void {
	useEffect(() => {
		let release: (() => void) | undefined;
		const see = (now: boolean) => {
			if (!now) {
				release?.();
				release = undefined;
			} else if (release === undefined) {
				const { promise, resolve } = Promise.withResolvers<void>();
				release = resolve;
				void navigator.locks.request(LOCK, { mode: "shared" }, () => promise);
			}
		};
		const look = () => see(isHere());
		look();
		const end = new AbortController();
		for (const event of ["focus", "blur"]) window.addEventListener(event, look, { signal: end.signal });
		document.addEventListener("visibilitychange", look, { signal: end.signal });
		return () => {
			end.abort();
			see(false);
		};
	}, []);
}

/** Whether people look at this tab, or at another where alerts are on. */
export async function isLookedAt(): Promise<boolean> {
	return isHere() || ((await navigator.locks.query()).held ?? []).some(({ name }) => name === LOCK);
}
