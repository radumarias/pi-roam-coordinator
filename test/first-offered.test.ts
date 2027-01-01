// The model a coordinator begins with where nobody chose one: the server takes the one Roam's own forms show.

import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { firstOffered as shownByRoam } from "@earendil-works/pi-roam/v1/web/providers";
import { firstOffered, inTime } from "../beginning.ts";

/** The provider `name` with `models`, as `SessionModels` lists it. */
const offers = (name: string, ...models: readonly string[]) =>
	// Cast: what a model can do is nothing to this.
	({
		provider: name,
		name,
		providerName: name,
		models: models.map((model) => ({ model })),
	}) as unknown as ProviderRows;

it("is the first model of the nearest provider that has any, as the forms show it", () => {
	const rows = [offers("far", "one", "two"), offers("near", "three", "four"), offers("empty")];
	assert.deepEqual(firstOffered(rows), { provider: "near", model: "three", thinking: "medium" });
	assert.deepEqual(firstOffered(rows), shownByRoam(rows));
});

it("is none where none is offered", () => {
	for (const rows of [[], [offers("empty")]]) assert.equal(firstOffered(rows), null);
});

it("isn't taken for none while a provider doesn't say what it has", async () => {
	await assert.rejects(inTime(new Promise(() => {}), context, 10), /isn't known yet: try again in a minute/);
	assert.equal(await inTime(Promise.resolve(null), context, 10_000), null);
});
