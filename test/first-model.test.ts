// The model the make form begins with: the one new sessions are set to where that is offered, else the first offered.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { firstModel } from "../first-model.ts";

/** The provider `name` with `models`, as the page holds them. */
const offers = (name: string, ...models: readonly string[]) =>
	// Cast: what a model can do is nothing to this.
	({
		provider: name,
		name,
		providerName: name,
		models: models.map((model) => ({ model })),
	}) as unknown as ProviderRows;

const choice = (provider: string, model: string, thinking: ModelChoice["thinking"]): ModelChoice => ({
	// Cast: as `offers` names it.
	provider: provider as ModelChoice["provider"],
	model: ids.model(model),
	thinking,
});

const ROWS = [offers("far", "one", "two"), offers("near", "three", "four"), offers("empty")];

describe("the model a new coordinator begins with", () => {
	it("is the one new sessions are set to, as it is set", () => {
		assert.deepEqual(firstModel(ROWS, choice("far", "two", "high")), choice("far", "two", "high"));
	});

	it("is the first one offered where none is set", () => {
		assert.deepEqual(firstModel(ROWS, null), choice("near", "three", "medium"));
	});

	it("is the first one offered where the one set isn't offered any more", () => {
		assert.deepEqual(firstModel(ROWS, choice("far", "gone", "high")), choice("near", "three", "medium"));
		assert.deepEqual(firstModel(ROWS, choice("gone", "two", "high")), choice("near", "three", "medium"));
	});

	it("is none where none is offered", () => {
		assert.equal(firstModel([], choice("far", "two", "high")), null);
		assert.equal(firstModel([offers("empty")], null), null);
	});
});
