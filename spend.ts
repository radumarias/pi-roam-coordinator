// What a workspace's sessions spent (`spend-store.ts`): kept as their workers tell it at the end of each run (`spentNow`),
// shown to people by what each sees (`usageSeen`) and read by the coordinator's agent (`usageOf`).

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type Host,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { UsageShown } from "./contract.ts";
import { SpendStore } from "./spend-store.ts";
import { lookOfSpent, NOTHING_SPENT, type Spent, sumOf, withSpent } from "./spent.ts";
import { type Known, namedAt, ownOf, spendOf } from "./standing.ts";

type Root = Pick<Host<PiRoamPrincipal>, "root">;

/**
 * Keeps `all` that `session` spent so far, and says whether it did: only where everyone here may know of it, so nothing
 * of a Private one, or one elsewhere.
 */
export const spentNow = (host: Root, known: Known, session: SessionId, all: Spent): Promise<boolean> =>
	host.root(async (root) => {
		if ((await namedAt(await ownOf(known, root), session, root)) === undefined) return false;
		await (await root.get(SpendStore, {})).set({ coordinator: known.coordinator, session, ...all }, root);
		return true;
	}, BACKGROUND_CONTEXT);

/** What `rows` spent of the `total` for someone who sees `sessions`. */
export function usageSeen(rows: UsageShown["rows"], total: Spent, sessions: ReadonlySet<string>): UsageShown {
	const seen = rows.filter(({ session }) => sessions.has(session));
	return { rows: seen, others: withSpent(total, sumOf(seen), "off") };
}

/** What sessions of `coordinator` spent as its agent reads that: some `threads`, all there ever were, and its `own`. */
export async function usageOf(
	coordinator: Known["coordinator"],
	{ threads, own }: { readonly threads: readonly SessionId[]; readonly own: SessionId },
	root: Ctx<PiRoamPrincipal>,
) {
	const { totals } = await root.get(SpendStore, {});
	const [by, all] = await Promise.all([
		spendOf(coordinator, [...threads, own], root),
		totals.of.page({ coordinator }, 1, root),
	]);
	const usage = {
		all: lookOfSpent(all.items[0] ?? NOTHING_SPENT),
		coordinator: lookOfSpent(by.get(own) ?? NOTHING_SPENT),
	};
	return { usage, by };
}
