// What is passed on of a pull request to its thread (`follow.ts`): what is news to it, how often it tries, and the text
// it hears.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FIRST, type Found, followText, logEnd, newsIn, type Passed, TRIES } from "../follow.ts";

const URL = "https://github.com/ann/tea/pull/12";
const BUILD = { key: "build", name: "build", url: "", id: "7", isJob: true, about: "" };
const LINT = { ...BUILD, key: "lint", name: "lint", id: "8" };
const OTHER = { ...BUILD, key: "build of another workflow", id: "9" };

/** A pull request with checks that ended, at `commit`; nothing is wrong with it but what `over` says. */
const found = (commit: string, over: Partial<Found> = {}): Found => ({
	commit,
	at: "2026-12-02T10:00:00Z",
	base: "main",
	isConflict: false,
	merges: over.isConflict !== true,
	remarks: [],
	failed: [],
	isHeldBack: false,
	any: true,
	passes: (over.failed ?? []).length === 0,
	fine: (over.failed ?? []).length === 0 ? ["build"] : [],
	isLong: false,
	...over,
});
const remark = (id: string, text = `Word ${id}`, at = "2026-12-02T10:00:00Z"): Passed => ({
	id,
	by: "ann",
	at,
	text,
	where: "",
	url: `${URL}#c1`,
	isMine: false,
});

describe("what is news", () => {
	const failing = (commit: string, over: Partial<Found> = {}) => found(commit, { failed: [BUILD], ...over });
	/** What a thread was told after as many tries as it gets. */
	const tired = () => {
		let kept = FIRST;
		for (let at = 1; at <= TRIES; at++) {
			const { news, after, isStuck } = newsIn(kept, failing(`c${at}`));
			assert.equal(news?.failed.length, 1);
			assert.equal(isStuck, false);
			assert.equal(newsIn(after, failing(`c${at}`)).news, undefined);
			kept = after;
		}
		return kept;
	};

	it("are failed checks once per commit, up to three tries in a row, until they pass or someone writes", () => {
		// Also where it left the last one as it is.
		const left = newsIn(tired(), failing(`c${TRIES}`));
		assert.deepEqual([left.news, left.isStuck], [undefined, true]);
		assert.equal(newsIn(newsIn(FIRST, failing("c1")).after, failing("c1")).isStuck, false);
		const over = newsIn(tired(), failing("c9"));
		assert.deepEqual([over.news, over.isStuck], [undefined, true]);
		assert.equal(newsIn(over.after, failing("c9")).isStuck, true);
		const passed = newsIn(over.after, found("c10")).after;
		assert.equal(newsIn(passed, failing("c11")).news?.failed.length, 1);
		const said = newsIn(over.after, failing("c9", { remarks: [remark("1")] }));
		assert.equal(said.news?.failed.length, 1);
	});

	it("don't begin anew before it is known that all is well", () => {
		const kept = tired();
		const unknown = [
			// Checks go on, none began yet, some were called off; and whether it merges isn't known.
			{ passes: false },
			{ passes: false, any: false, fine: [] },
			// The one that failed is still to begin.
			{ fine: ["quick"] },
			{ merges: false },
		];
		for (const over of unknown)
			assert.equal(newsIn(newsIn(kept, found("c9", over)).after, failing("c9")).isStuck, true, JSON.stringify(over));
		// Nor by a conflict in between.
		const conflict = newsIn(newsIn(FIRST, failing("c1")).after, found("c2", { isConflict: true, fine: [] })).after;
		assert.equal(newsIn(conflict, found("c3", { fine: ["quick"] })).after.tries, 2);
		assert.equal(newsIn(conflict, found("c3")).after.tries, 0);
		// Nor by the one of two that began first.
		const both = newsIn(newsIn(FIRST, failing("c1")).after, failing("c1", { failed: [BUILD, LINT] })).after;
		assert.equal(newsIn(both, found("c2", { fine: ["lint"] })).after.tries, 1);
		assert.equal(newsIn(both, found("c2", { fine: ["lint", "build"] })).after.tries, 0);
		// One that is called something else now is waited for a while, which is asked about again.
		const renamed = newsIn(both, found("c2", { fine: ["lint", "build 2"] }));
		assert.deepEqual([renamed.after.tries, renamed.isOpen], [1, true]);
		const late = newsIn(both, found("c2", { fine: ["lint", "build 2"], isLong: true }));
		assert.deepEqual([late.after.tries, late.isOpen], [0, false]);
		// Without checks nothing more than that comes of a conflict that is gone.
		let clashes = FIRST;
		for (let at = 1; at <= TRIES; at++) clashes = newsIn(clashes, found(`c${at}`, { isConflict: true })).after;
		assert.equal(clashes.tries, TRIES);
		const none = { any: false, passes: false, fine: [] };
		assert.equal(newsIn(clashes, found("c9", none)).after.tries, 0);
		// Where a check failed before, they may still begin for a while.
		const early = newsIn(both, found("c2", none));
		assert.deepEqual([early.after.tries, early.isOpen], [1, true]);
		const gone = newsIn(both, found("c2", { ...none, isLong: true }));
		assert.deepEqual([gone.after.tries, gone.isOpen], [0, false]);
	});

	it("are checks that failed later on the same commit, too, which is no other try", () => {
		const first = newsIn(FIRST, failing("c1")).after;
		const { news, after } = newsIn(first, failing("c1", { failed: [BUILD, LINT] }));
		assert.deepEqual(
			news?.failed.map(({ name }) => name),
			["lint"],
		);
		assert.equal(after.tries, 1);
		assert.equal(newsIn(after, failing("c1", { failed: [BUILD, LINT] })).news, undefined);
		assert.equal(newsIn(after, failing("c2")).news?.failed.length, 1);
		// Also of the same name.
		assert.equal(newsIn(first, failing("c1", { failed: [BUILD, OTHER] })).news?.failed.length, 1);
	});

	it("are the same ones on the same commit, too, where all was well in between", () => {
		const both = failing("c1", { isConflict: true });
		const well = newsIn(newsIn(FIRST, both).after, found("c1")).after;
		const { news, after } = newsIn(well, both);
		assert.deepEqual([news?.failed.length, news?.isConflict, after.tries], [1, true, 1]);
	});

	it("is a conflict once per commit, counted as a try", () => {
		const conflict = found("c1", { isConflict: true });
		const { news, after } = newsIn(FIRST, conflict);
		assert.equal(news?.isConflict, true);
		assert.equal(after.tries, 1);
		assert.equal(newsIn(after, conflict).news, undefined);
	});

	it("are words nobody passed on yet, not too many at once, whenever they were written", () => {
		// All of one review have the same time.
		const remarks = Array.from({ length: 25 }, (_, at) => remark(`${at}`));
		const first = newsIn(FIRST, found("c1", { remarks }));
		assert.equal(first.news?.remarks.length, 20);
		assert.equal(first.isOpen, true);
		const second = newsIn(first.after, found("c1", { remarks }));
		assert.deepEqual(
			[second.news?.remarks[0]?.text, second.news?.remarks.length, second.isOpen],
			["Word 20", 5, false],
		);
		assert.equal(newsIn(second.after, found("c1", { remarks })).news, undefined);
		// Known only now to be by who may change the repository.
		const late = remark("late", "Keep the flag", "2026-12-01T10:00:00Z");
		assert.equal(newsIn(second.after, found("c1", { remarks: [late, ...remarks] })).news?.remarks.length, 1);
	});

	it("are a thread's own words no more than a few times in a row, where it didn't mark them", () => {
		const during = { from: Date.parse("2026-12-02T10:00:00Z"), to: Date.parse("2026-12-02T10:10:00Z") };
		const own = (id: string) => ({ ...remark(id, "Done", "2026-12-02T10:05:00Z"), isMine: true });
		let kept = FIRST;
		const remarks: Passed[] = [];
		for (let at = 1; at <= TRIES; at++) {
			remarks.push(own(`${at}`));
			const { news, after } = newsIn(kept, found("c1", { remarks }), { during });
			assert.equal(news?.remarks.length, 1);
			kept = after;
		}
		remarks.push(own("more"));
		const over = newsIn(kept, found("c1", { remarks }), { during });
		assert.deepEqual([over.news, over.after.tries, over.after.aside], [undefined, TRIES, ["more"]]);
		// A person writes with the same sign-in, at another time.
		const person = { ...remark("person", "No, two", "2026-12-02T11:00:00Z"), isMine: true };
		const { news, after } = newsIn(over.after, found("c1", { remarks: [...remarks, person] }), { during });
		// What was left out may have been a person's, too.
		assert.deepEqual([news?.remarks.map(({ id }) => id), after.tries, after.aside], [["more", "person"], 0, []]);
		// Nor does it keep it from beginning anew once all is well.
		const well = newsIn(over.after, found("c2", { remarks }), { during });
		assert.deepEqual([well.news, well.after.tries, well.after.aside], [undefined, 0, ["more"]]);
	});

	it("keep no more in mind than is there", () => {
		const { after } = newsIn(FIRST, found("c1", { remarks: [remark("1"), remark("2")] }));
		assert.deepEqual(newsIn(after, found("c1", { remarks: [remark("2"), remark("3")] })).after.heard, ["2", "3"]);
	});

	it("are no words from before people switched it on", () => {
		const since = Date.parse("2026-12-02T10:30:00Z");
		const remarks = [remark("1"), remark("2", "New", "2026-12-02T10:40:00Z")];
		const { news } = newsIn(FIRST, found("c1", { remarks }), { since });
		assert.deepEqual(
			news?.remarks.map(({ text }) => text),
			["New"],
		);
	});
});

describe("the text", () => {
	const details = found("abc1234def", {
		failed: [BUILD],
		isConflict: true,
		remarks: [remark("1", "Use two spoons\r> not one")],
	});
	const { news } = newsIn(FIRST, details);
	const text = followText({ number: 12, url: URL, news: news!, whys: new Map([["7", "expected 2\ngot 1"]]) });

	it("names what failed with the end of its log, the conflict and the words, all of it quoted", () => {
		assert.match(text, /^A check failed on pull request #12: build\./);
		assert.match(text, /> expected 2\n\s*> got 1/);
		assert.match(text, /conflicts with `main`/);
		assert.match(text, /ann.*\n\s*> Use two spoons\n\s*> > not one/);
		assert.match(text, /commit and push/);
		assert.match(text, /<!-- by a thread -->/);
	});

	it("says only what there is", () => {
		const only = newsIn(FIRST, { ...details, failed: [], isConflict: false }).news!;
		const said = followText({ number: 12, url: URL, news: only, whys: new Map() });
		assert.match(said, /^New comments on pull request #12\./);
		assert.doesNotMatch(said, /conflict|failed/);
	});

	it("cuts a long comment and says where the rest is", () => {
		const long = found("c1", { remarks: [remark("1", "x".repeat(9_000))] });
		const said = followText({ number: 12, url: URL, news: newsIn(FIRST, long).news!, whys: new Map() });
		assert.ok(said.length < 6_000);
		assert.ok(said.includes(`${URL}#c1`));
	});
});

it("ends a log where it failed, before what is cleaned up after that", () => {
	const line = (text: string) => `build\tUNKNOWN STEP\t2026-12-02T11:58:00.1234567Z ${text}`;
	const failure = ["got 1", "##[error]Process completed with exit code 1."];
	const clean = Array.from({ length: 90 }, (_, at) => `[command]git config ${at}`);
	const log = ["\uFEFFfirst", ...failure, ...clean].map(line).join("\n");
	assert.equal(logEnd(log), ["first", ...failure].join("\n"));
});

it("keeps all lines of the last error, and reads a log GitHub gives by itself, too", () => {
	const time = "2026-12-02T11:58:00.1234567Z ";
	const log = [
		"##[error]Not this one",
		"a\tb\tc",
		"##[error]2 files are not formatted:",
		"a.ts",
		"b.ts",
		"Post job cleanup.",
		"more",
	];
	const kept = log.slice(0, 5).join("\n");
	assert.equal(logEnd(log.map((line) => time + line).join("\n")), kept);
	assert.equal(logEnd(log.map((line) => `build\tCheck\t${time}${line}`).join("\n")), kept);
});

it("keeps the end of a log, without what gh and terminals add to each line", () => {
	const line = (text: string) => `build\tRun tests\t2026-12-02T11:58:00.1234567Z ${text}`;
	const log = [...Array.from({ length: 200 }, (_, at) => line(`line ${at}`)), line("\u001b[31mfailed\u001b[0m"), ""];
	const end = logEnd(log.join("\n"));
	assert.ok(end.endsWith("line 199\nfailed"));
	assert.doesNotMatch(end, /line 1\n|Run tests|2026/);
	assert.ok(logEnd("x".repeat(100_000)).length <= 6_000);
	assert.equal(logEnd(""), "");
});
