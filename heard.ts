// Which of the notices a page is given are news to it (`hearing`). It is given the newest few: as some go, older ones
// move up that it never had, and those are no news.

import { type EpochMs, NO_TIME } from "@earendil-works/pi-roam/v1";

/** What a page had: `ids`, and when the newest of it was (`at`). */
export type Heard = { readonly ids: ReadonlySet<string>; readonly at: EpochMs };

/** The news in `now`, the newest first there, of a page that `before` had; the oldest first. None as it opens. */
export function hearing<N extends { readonly id: string; readonly at: EpochMs }>(
	before: Heard | undefined,
	now: readonly N[],
): { readonly news: readonly N[]; readonly heard: Heard } {
	const news =
		before === undefined ? [] : now.filter(({ id, at }) => at >= before.at && !before.ids.has(id)).toReversed();
	const at = [before?.at ?? NO_TIME, ...now.map((one) => one.at)].reduce((a, b) => (a > b ? a : b));
	return { news, heard: { ids: new Set([...(before?.ids ?? []), ...now.map(({ id }) => id)]), at } };
}
