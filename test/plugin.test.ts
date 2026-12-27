// The fork's own name (`plugin.ts`): the plugin stands beside the one it was forked from, so nothing it declares or
// keeps may carry that one's name.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { CoordinatedWorkspace, CoordinatorApp, CoordinatorKind, CoordinatorToolsKind } from "../contract.ts";
import { coordinatorPlugin } from "../plugin.ts";
import { toolName } from "../tool-names.ts";

const NAME = "radumarias.coordinator";

it("has one name of its own, in its manifest and in what it declares", async () => {
	const manifest = JSON.parse(await readFile(new URL("../plugin.json", import.meta.url), "utf8"));
	assert.equal(manifest.name, NAME);
	assert.equal(coordinatorPlugin.name, NAME);
	const names = [CoordinatedWorkspace.name, CoordinatorKind.name, CoordinatorToolsKind.name, CoordinatorApp];
	for (const name of names) assert.ok(name.startsWith(`${NAME}.`), name);
	assert.equal(toolName("start"), "radumarias__coordinator__coordinator__start");
});
