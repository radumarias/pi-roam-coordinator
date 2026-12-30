// The overview's groups: each thread in the one that says what it needs from the reader, the last active first.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf, sessionOf } from "@earendil-works/pi-roam/v1";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import type { FolderState, PullState } from "../contract.ts";
import { groupThreads, isAnyAtWork, QUIET_MS, type ThreadRow } from "../groups.ts";

const NOW = 100 * QUIET_MS;

/** A thread `name`, read up to its last answer unless `over` says otherwise. */
function row(name: string, over: Partial<ThreadRow["status"]> & { readonly age?: number } = {}): ThreadRow {
	const { age = 1_000, ...status } = over;
	return {
		session: sessionOf(ids.workspace(name)),
		name,
		private: false,
		touchedAt: epochOf(NOW - age),
		status: { attention: "none", summary: { answeredAt: 5 }, marks: { [ReadAt.name]: 5 }, ...status },
	};
}

/** The names in each group that has any, `resolved` and `asking` naming the threads marked so or with a request. */
function grouped(
	rows: readonly ThreadRow[],
	{
		resolved = [] as string[],
		asking = [] as string[],
		folders = {} as Record<string, FolderState>,
		pulls = {} as Record<string, PullState | readonly PullState[]>,
		stuck = [] as string[],
		limited = [] as string[],
	} = {},
) {
	const of = (names: readonly string[]) =>
		rows.filter(({ name }) => names.includes(name)).map(({ session }) => session);
	const notes = of(resolved).map(
		(session) => [session, { session, line: "", resolved: true, asking: false }] as const,
	);
	const groups = groupThreads(rows, {
		notes: new Map(notes),
		requests: new Map(of(asking).map((session) => [session, ["a request"]])),
		readOnly: new Set(),
		limits: new Map(of(limited).map((session) => [session, epochOf(NOW + 1_000)])),
		folders: new Map(rows.flatMap(({ name, session }) => (folders[name] ? [[session, folders[name]]] : []))),
		pulls: new Map(
			rows.flatMap(({ name, session }) => {
				const states = [pulls[name] ?? []].flat();
				const pull = {
					session,
					number: 1,
					url: "https://github.com/ann/tea/pull/1",
					title: "",
					failed: 0,
					others: 0,
				};
				return [[session, states.map((state) => ({ ...pull, state, stuck: stuck.includes(name) }))]];
			}),
		),
		markOf,
		// The marks are an open map: this one is a number.
		readAt: (status) => status.marks[ReadAt.name] as number | undefined,
		now: NOW,
	});
	return Object.fromEntries(
		[...groups].flatMap(([group, threads]) =>
			threads.length === 0 ? [] : [[group, threads.map(({ name }) => name)]],
		),
	);
}

describe("the overview's groups", () => {
	it("counts one whose folder is being made ready as at work", () => {
		const rows = [row("idle"), row("ready soon"), row("went on", { attention: "working" })];
		assert.deepEqual(
			grouped(rows, { folders: { "ready soon": "preparing", idle: "ready" }, resolved: ["ready soon"] }),
			{
				working: ["ready soon", "went on"],
				idle: ["idle"],
			},
		);
	});

	it("puts one whose folder could not be made where someone sees to it, unless it works or is resolved", () => {
		const rows = [row("broken"), row("goes on", { attention: "working" }), row("done")];
		const failed = { broken: "failed", "goes on": "failed", done: "failed" } as const;
		assert.deepEqual(grouped(rows, { folders: failed, resolved: ["done"] }), {
			waiting: ["broken"],
			working: ["goes on"],
			resolved: ["done"],
		});
	});

	it("counts one that goes on by itself after a usage limit as at work, unless it is resolved or asks", () => {
		const failed = { attention: "failed" } as const;
		const rows = [row("goes on", failed), row("done", failed), row("asks", failed), row("failed", failed)];
		assert.deepEqual(grouped(rows, { limited: ["goes on", "done", "asks"], resolved: ["done"], asking: ["asks"] }), {
			waiting: ["asks", "failed"],
			working: ["goes on"],
			resolved: ["done"],
		});
	});

	it("puts one with an open pull request where it is read, or lands, a draft where it would be without", () => {
		const open = ["running", "failed", "conflict", "changes", "approved", "open"] as const;
		const pulls = { ...Object.fromEntries(open.map((state) => [state, state])), landing: "landing" } as const;
		const rows = [...open, "landing"].map((name) => row(name));
		assert.deepEqual(grouped(rows, { pulls }), { ready: open, landing: ["landing"] });
		const others = { draft: "draft", merged: "merged", closed: "closed" } as const;
		assert.deepEqual(
			grouped(
				Object.keys(others).map((name) => row(name)),
				{ pulls: others },
			),
			{
				idle: ["draft", "merged", "closed"],
			},
		);
	});

	it("puts a question, work, being resolved and a failure before a pull request", () => {
		const rows = [
			row("asks"),
			row("works", { attention: "working" }),
			row("done"),
			row("failed", { attention: "failed" }),
		];
		const pulls = { asks: "open", works: "open", done: "landing", failed: "approved" } as const;
		assert.deepEqual(grouped(rows, { asking: ["asks"], resolved: ["done"], pulls }), {
			waiting: ["asks", "failed"],
			working: ["works"],
			resolved: ["done"],
		});
	});

	it("puts one with several pull requests where the one is that needs most", () => {
		const pulls = {
			"one waits": ["merged", "landing", "open"],
			"one lands": ["merged", "landing", "draft"],
			"one is begun": ["merged", "draft"],
			over: ["merged", "closed"],
		} as const;
		const rows = Object.keys(pulls).map((name) => row(name, { age: QUIET_MS + 1 }));
		assert.deepEqual(grouped(rows, { pulls }), {
			ready: ["one waits"],
			landing: ["one lands"],
			idle: ["one is begun"],
			resolved: ["over"],
		});
	});

	it("never resolves one with an open pull request for being quiet", () => {
		const names = ["open", "draft", "landing", "merged", "closed"] as const;
		const rows = names.map((name) => row(name, { age: QUIET_MS + 1 }));
		assert.deepEqual(grouped(rows, { pulls: Object.fromEntries(names.map((name) => [name, name])) }), {
			ready: ["open"],
			landing: ["landing"],
			idle: ["draft"],
			resolved: ["merged", "closed"],
		});
	});

	it("puts each thread where it says what it needs", () => {
		const rows = [
			row("asks", { attention: "working" }),
			row("failed", { attention: "failed" }),
			row("works", { attention: "working" }),
			row("news", { marks: { [ReadAt.name]: 1 } }),
			row("idle"),
			row("done"),
			row("old", { age: QUIET_MS + 1 }),
		];
		assert.deepEqual(grouped(rows, { resolved: ["done"], asking: ["asks"] }), {
			waiting: ["asks", "failed"],
			working: ["works"],
			unread: ["news"],
			idle: ["idle"],
			resolved: ["done", "old"],
		});
	});

	it("counts an answer in a thread never opened as news, a thread without an answer not", () => {
		assert.deepEqual(
			grouped([row("answered", { marks: {} }), row("empty", { marks: {}, summary: { answeredAt: 0 } })]),
			{
				unread: ["answered"],
				idle: ["empty"],
			},
		);
	});

	it("brings a resolved thread back while it asks or works, not for news or a failure", () => {
		const names = ["asks", "works", "news", "failed"];
		const rows = [
			row("asks"),
			row("works", { attention: "working" }),
			row("news", { marks: {} }),
			row("failed", { attention: "failed" }),
		];
		assert.deepEqual(grouped(rows, { resolved: names, asking: ["asks"] }), {
			waiting: ["asks"],
			working: ["works"],
			resolved: ["news", "failed"],
		});
	});

	it("says of a thread at work again after its question neither that it waits nor what it asked", () => {
		const threads = [row("resumed", { attention: "working" }), row("waits")];
		const groups = groupThreads(threads, {
			notes: new Map(
				threads.map(({ session }) => [session, { session, line: "I asked", resolved: false, asking: true }]),
			),
			requests: new Map(),
			readOnly: new Set(),
			limits: new Map(),
			folders: new Map(),
			pulls: new Map(),
			markOf,
			readAt: () => 5,
			now: NOW,
		});
		const said = [...groups.values()].flat().map(({ name, asking, line }) => [name, asking, line]);
		assert.deepEqual(said, [
			["resumed", false, ""],
			["waits", true, "I asked"],
		]);
	});

	it("tells whether a pause has something to stop, whatever group that is in", () => {
		const isAny = (one: ThreadRow) => isAnyAtWork(new Map([["waiting", [one]]]));
		assert.equal(isAny(row("rests")), false);
		assert.equal(isAny(row("runs", { summary: { run: "busy", busy: 1 } })), true);
		assert.equal(isAny(row("its subagent runs", { summary: { run: "idle", busy: 1 } })), true);
		assert.equal(isAny({ ...row("Private", { summary: { run: "busy", busy: 1 } }), private: true }), false);
	});

	it("shows the last active first", () => {
		assert.deepEqual(grouped([row("first", { age: 30 }), row("last", { age: 10 }), row("middle", { age: 20 })]), {
			idle: ["last", "middle", "first"],
		});
	});

	it("has one wait for a person whose checks fail however often it tried, unless it works or is done with", () => {
		const names = ["tries", "gave up", "at it", "done"];
		const pulls = Object.fromEntries(names.map((name) => [name, "failed" as const]));
		const rows = names.map((name) => (name === "at it" ? row(name, { attention: "working" }) : row(name)));
		assert.deepEqual(grouped(rows, { pulls, stuck: names.slice(1), resolved: ["done"] }), {
			ready: ["tries"],
			waiting: ["gave up"],
			working: ["at it"],
			resolved: ["done"],
		});
	});
});
