// The store of what the coordinator suggests (`SuggestStore`): threads nobody started yet, in the order it named them. A
// table of its own, beside the others.

import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	json,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { CoordinatorId, SUGGESTED_MAX, Suggestion } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { Task } from "./queue-store.ts";

const Of = obj({ coordinator: CoordinatorId });
const Some = obj({ coordinator: CoordinatorId, ids: arr(str()) });

const Suggested = obj({ id: str(), ...Task, readOnly: bool() });

/** A new thread to be that waits for someone's word, whole. */
export type Suggested = Static<typeof Suggested>;

export const SuggestStore = coordinatorPlugin.local("suggest", {
	version: 1,
	params: {},
	members: {
		/** A Coordinator's in their order, without their texts, which may be long. */
		items: queries(Suggestion, { of: Of }),
		/** Puts all of `tasks` behind the others; `false`, and none, where that would be too many. */
		add: method(obj({ coordinator: CoordinatorId, tasks: arr(Suggested) }), bool()),
		/** Those of `ids` that are there still, whole and in their order. */
		tasks: method(Some, arr(Suggested)),
		remove: method(Some, nul()),
		clear: method(Of, nul()),
	},
});

const Suggestions = coordinatorPlugin.table("suggested", {
	version: 1,
	columns: {
		id: str(),
		coordinator: CoordinatorId,
		place: int(),
		title: str(),
		text: str(),
		line: str(),
		model: json(Task.model, { version: 1 }),
		code: bool(),
		readOnly: bool(),
	},
	key: ["id"],
	indexes: { by_coordinator: ["coordinator", "place"] },
});

/** Serves `SuggestStore` on `host`. */
export function serveSuggestStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SuggestStore, (_params, self) => {
		const suggested = self.table(Suggestions);
		// Index `by_coordinator`.
		const inOrder = ({ coordinator }: { coordinator: CoordinatorId }) =>
			query(Suggestions)
				.where((row) => eq(row.coordinator, coordinator))
				.orderBy((row) => row.place);
		return {
			items: self.queries(
				suggested,
				{
					map: ({ id, title, line, readOnly }) => ({ id, title, line, readOnly }),
					reads: ["id", "title", "line", "readOnly"],
				},
				{ of: (args: { coordinator: CoordinatorId }) => inOrder(args) },
			),
			add: ({ coordinator, tasks }, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(suggested, inOrder({ coordinator }), SUGGESTED_MAX);
					if (items.length + tasks.length > SUGGESTED_MAX) return false;
					const after = (items.at(-1)?.place ?? 0) + 1;
					for (const [at, task] of tasks.entries()) tx.put(suggested, { ...task, coordinator, place: after + at });
					return true;
				}, ctx),
			tasks: async ({ coordinator, ids }, ctx) => {
				const { items } = await suggested.page(inOrder({ coordinator }), SUGGESTED_MAX, ctx);
				return items
					.filter(({ id }) => ids.includes(id))
					.map(({ coordinator: _of, place: _place, ...task }) => task);
			},
			remove: ({ coordinator, ids }, ctx) =>
				self.tx(async (tx) => {
					for (const id of ids)
						if ((await tx.get(suggested, { id }))?.coordinator === coordinator) tx.delete(suggested, { id });
					return null;
				}, ctx),
			clear: ({ coordinator }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(suggested, (row) => eq(row.coordinator, coordinator));
					return null;
				}, ctx),
		};
	});
}
