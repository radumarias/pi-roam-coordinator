// Which of the notices a page is given are news to it (`hearing`). It is given the newest few: as some go, older ones
// move up that it never had, and those are no news. No two of a Coordinator's are of one time (`NoticeStore.add`).

import { type EpochMs, NO_TIME } from "@earendil-works/pi-roam/v1";

/** The news in `now`, the newest first there, for a page that had all up to `before`; the oldest first. None as it opens. */
export function hearing<N extends { readonly at: EpochMs }>(
	before: EpochMs | undefined,
	now: readonly N[],
): { readonly news: readonly N[]; readonly newest: EpochMs } {
	const news = before === undefined ? [] : now.filter(({ at }) => at > before).toReversed();
	return { news, newest: news.at(-1)?.at ?? before ?? now[0]?.at ?? NO_TIME };
}
