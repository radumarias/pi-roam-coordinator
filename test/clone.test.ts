// Which project what someone typed or pasted into the make form names (`clone.ts`), and what git is given of it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSameProject, wantedIn } from "../clone.ts";

const TEA = "https://github.com/ann/tea.git";

describe("the project to clone", () => {
	it("is read of its name, its page's address and what GitHub gives to clone it with", () => {
		for (const typed of [
			"ann/tea",
			" ann/tea ",
			"github.com/ann/tea",
			"www.github.com/ann/tea",
			"https://github.com/ann/tea",
			"https://GitHub.com/ann/tea/",
			"http://github.com/ann/tea.git",
			"https://github.com/ann/tea/tree/main/shop",
			"https://github.com/ann/tea/pull/12#discussion",
			"https://github.com/ann/tea?tab=readme-ov-file",
			"gh repo clone ann/tea",
			"git clone https://github.com/ann/tea.git",
		])
			assert.equal(wantedIn(typed)?.address, TEA, typed);
		assert.deepEqual(wantedIn("ann/tea")?.repository, { host: "github.com", owner: "ann", name: "tea", ssh: false });
		assert.equal(wantedIn("ann/.github")?.repository.name, ".github");
		assert.equal(wantedIn("https://tea.ghe.com/ann/tea")?.address, "https://tea.ghe.com/ann/tea.git");
	});

	it("goes through ssh where the address does, also by a name of ssh's own", () => {
		for (const address of ["git@github.com:ann/tea.git", "ssh://git@github.com/ann/tea.git", "git@work:ann/tea"]) {
			assert.equal(wantedIn(address)?.address, address);
			assert.equal(wantedIn(address)?.repository.name, "tea");
		}
	});

	it("keeps no password", () => {
		assert.equal(wantedIn("https://ann:secret@github.com/ann/tea.git")?.address, TEA);
		assert.equal(wantedIn("ssh://git:secret@github.com/ann/tea.git"), undefined);
	});

	it("is none for anything else, nor what a command could take for an option or a program", () => {
		for (const typed of [
			"",
			"tea",
			"github.com/ann",
			"https://github.com/ann",
			"https://github.com",
			"/home/ann/tea",
			"~/dev/tea",
			"../tea",
			"./tea",
			"C:\\dev\\tea",
			"file:///home/ann/tea",
			"https://gitlab.com/ann/tea",
			"ext::sh -c touch% /tmp/x",
			"-u/tea",
			"ann/-tea",
			"--upload-pack=x/tea",
			"ssh://-oProxyCommand=x@github.com/ann/tea",
			"-oProxyCommand=x@github.com:ann/tea",
			"git@-host:ann/tea",
			"ann/..",
			"ann/.git",
			"ann/tea; rm x",
			"ann/tea black/tea",
		])
			assert.equal(wantedIn(typed), undefined, typed);
	});
});

it("knows one project by any of its addresses, and no other for it", () => {
	const same = (one: string, other: string) => isSameProject(wantedIn(one)!.repository, wantedIn(other)!.repository);
	for (const address of ["Ann/Tea", "git@github.com:ann/tea.git", "git@work:ann/tea.git"])
		assert.equal(same("ann/tea", address), true, address);
	for (const address of ["leo/tea", "ann/black", "https://tea.ghe.com/ann/tea", "git@git.example.com:ann/tea"])
		assert.equal(same("ann/tea", address), false, address);
});
