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
import { SPENDERS_MAX } from "./contract.ts";
import { SpendStore } from "./spend-store.ts";
import { lookOfSpent, NOTHING_SPENT, type Spent, sumOf } from "./spent.ts";
import { type Known, namedAt, ownOf } from "./standing.ts";

/** Keeps `all` that `session` spent so far, where everyone here may know of it: nothing of a Private one, or one moved. */
export const spentNow = (host: Root, known: Known, session: SessionId, all: Spent): Promise<null> =>
	host.root(async (root) => {
		if ((await namedAt(await ownOf(known, root), session, root)) === undefined) return null;
		return (await root.get(SpendStore, {})).set({ coordinator: known.coordinator, session, ...all }, root);
	}, BACKGROUND_CONTEXT);

type Root = Pick<Host<PiRoamPrincipal>, "root">;

type Row = Spent & { readonly session: string };

/** What `rows` spent for someone who sees `sessions`; `more`: there are others still. */
export function usageSeen(rows: readonly Row[], sessions: ReadonlySet<string>, more: boolean): UsageShown {
	const seen = rows.filter(({ session }) => sessions.has(session));
	const others = rows.filter(({ session }) => !sessions.has(session));
	// Cast: a session the reader sees is no text of ours.
	return { rows: seen as UsageShown["rows"], others: sumOf(others), more };
}

/** What each session of `coordinator` spent, whose own is `own`, and all of them, as its agent reads that. */
export async function usageOf(
	{ coordinator, own }: { readonly coordinator: Known["coordinator"]; readonly own: string },
	root: Ctx<PiRoamPrincipal>,
) {
	const { spend } = await root.get(SpendStore, {});
	const { items } = await spend.of.page({ coordinator }, SPENDERS_MAX, root);
	const by = new Map(items.map((row) => [row.session, row]));
	const usage = { all: lookOfSpent(sumOf(items)), coordinator: lookOfSpent(by.get(own) ?? NOTHING_SPENT) };
	return { usage, of: (session: SessionId) => ({ usage: lookOfSpent(by.get(session) ?? NOTHING_SPENT) }) };
}
