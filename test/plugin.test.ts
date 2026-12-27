// The fork's own name (`plugin.ts`): it stands beside the plugin it was forked from, so nothing here may carry that one's
// name, also after its changes are merged in.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { messages } from "../messages.ts";
import { toolName } from "../tool-names.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The other plugin's name, as an id or in a tool's name. */
const THEIRS = /badlogic(\.|__)coordinator/;

it("names its tools by its own name", () => {
	assert.equal(toolName("start"), "radumarias__coordinator__coordinator__start");
});

it("is told apart by its titles where both plugins are installed", async () => {
	const { title } = JSON.parse(await readFile(`${ROOT}plugin.json`, "utf8"));
	assert.equal(title, "Project coordinator");
	const texts = JSON.stringify(messages.translations);
	for (const text of [title, "Project coordinator tools", "Projektkoordinator", "Projektkoordinator-Werkzeuge"])
		assert.ok(texts.includes(`"${text}"`), text);
});

it("never uses the name of the plugin it was forked from", async () => {
	const files = [...(await readdir(ROOT)), ...(await readdir(`${ROOT}test`)).map((name) => `test/${name}`)];
	const found: string[] = [];
	for (const file of files)
		if (/\.(ts|tsx|css|json|md)$/.test(file) && THEIRS.test(await readFile(ROOT + file, "utf8"))) found.push(file);
	assert.deepEqual(found, []);
});
