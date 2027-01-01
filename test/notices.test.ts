// Notices on a real server with faux models and a stand-in for the service that passes them on: a thread that asks or
// fails is told of once, tried again while that service is away, and nothing of it goes where it mustn't.

import assert from "node:assert/strict";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	epochNow,
	epochPlus,
	NO_TIME,
	Request,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { person, TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import type { AlertsShown, Notice, SetAlerts } from "../contract.ts";
import { NoticeStore } from "../notice-store.ts";
import {
	alertsFor,
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	modelAnswering,
	newSession,
	notesOf,
	noticesFor,
	pluginCopy,
	questionsFor,
	reportingAs,
	saidIn,
	say,
	script,
	setPrivate,
	type Tea,
	thisMachine,
	type World,
	worldOf,
} from "./world.ts";

type Got = { readonly path: string; readonly headers: Readonly<Record<string, unknown>>; readonly body: string };

let world: World;
let plugin: string;
let service: Server;
let got: Got[];
/** What the service answers. */
let answers: number;
let address: string;

beforeEach(async () => {
	got = [];
	answers = 200;
	service = createServer((request, response) => {
		const parts: Buffer[] = [];
		request.on("data", (part: Buffer) => parts.push(part));
		request.on("end", () => {
			got.push({ path: request.url!, headers: request.headers, body: Buffer.concat(parts).toString() });
			response
				.writeHead(answers, answers === 302 ? { Location: "/elsewhere" } : {})
				.end("secret words of the service");
		});
	});
	service.listen(0, "127.0.0.1");
	await once(service, "listening");
	address = `http://127.0.0.1:${(service.address() as AddressInfo).port}/hidden-topic`;
	plugin = await pluginCopy();
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	service.closeAllConnections();
	service.close();
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

const ASK = script(`return await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });`);
const BASE = "https://pi.example/";

const set = (tea: Tea, alerts: SetAlerts, who = world.owner) =>
	coordinating(world, who, tea, (ref, ctx) => withTicks(ref, "configure")!.setAlerts(alerts, ctx));
const alertsOf = (tea: Tea, test: (alerts: AlertsShown) => boolean, what: string) => alertsFor(world, tea, test, what);
const noticesOf = (tea: Tea, test: (all: readonly Notice[]) => boolean, what: string) =>
	noticesFor(world, world.owner, tea, test, what);

const settingOf = ({ coordinator }: Tea) =>
	world.t.host.root(async (ctx) => (await ctx.get(NoticeStore, {})).setting({ coordinator }, ctx), context);

/** Has all that waits to be sent be due now. */
const dueNow = ({ coordinator }: Tea) =>
	world.t.host.root(async (ctx) => {
		const store = await ctx.get(NoticeStore, {});
		const rows = await store.waiting({ coordinator, at: epochPlus(epochNow(), 24 * 3_600_000) }, ctx);
		const { trouble, address: tried } = await store.setting({ coordinator }, ctx);
		await store.later({ coordinator, ids: rows.map(({ id }) => id), at: epochNow(), tried, trouble }, ctx);
	}, context);

/** How much waits to be sent, now or later. */
const waitingOf = ({ coordinator }: Tea) =>
	world.t.host.root(async (ctx) => {
		const at = epochPlus(epochNow(), 24 * 3_600_000);
		return (await (await ctx.get(NoticeStore, {})).waiting({ coordinator, at }, ctx)).length;
	}, context);

/** A workspace whose coordinator starts one thread, "Green", that asks people something. */
async function asking(alerts?: SetAlerts) {
	const model = await modelAnswering(world, [ASK, "I asked.", "Still waiting."]);
	const tea = await coordinatorAnswering(world, ["Hi."]);
	if (alerts !== undefined) await set(tea, alerts);
	const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
		ref.start({ title: "Green", brief: "Ask", model }, ctx),
	);
	await notesOf(world, world.owner, tea, ([note]) => note?.asking === true, "it asking");
	return { tea, thread: thread! };
}

describe("a thread that asks people something", () => {
	it("is told of once, with a link to it, and listed for the page", async () => {
		const { tea, thread } = await asking({ address, form: "ntfy", base: BASE });
		await eventually(async () => got.length > 0, "the alert");
		const [{ path, headers, body }] = got as [Got];
		assert.equal(path, "/hidden-topic");
		assert.equal(headers.title, "Tea: Green asks you something");
		assert.equal(headers.click, `${BASE}at/w/${thread}`);
		assert.match(body, /Oak\?/);
		const [notice] = await noticesOf(tea, ({ length }) => length === 1, "the notice");
		assert.deepEqual([notice!.event, notice!.session, notice!.name], ["asks", thread, "Green"]);
		assert.match(notice!.text, /Oak\?/);
		// What it says next asks nothing new.
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "Any news?" }, ctx));
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Still waiting.", "its answer");
		await noticesOf(tea, ({ length }) => length === 1, "one notice");
		assert.equal(got.length, 1);
	});

	it("isn't done while its question waits, whatever else it says", async () => {
		const { tea, thread } = await asking({ events: ["asks", "done"] });
		await coordinatingAs(world, tea, (ref, ctx) => ref.tell({ thread, message: "Any news?" }, ctx));
		await notesOf(world, world.owner, tea, ([note]) => note?.line === "Still waiting.", "its answer");
		const all = await noticesOf(tea, ({ length }) => length > 0, "its notices");
		assert.deepEqual(
			all.map(({ event }) => event),
			["asks"],
		);
	});

	it("is told of again while the service is away, but not where it refuses", async () => {
		answers = 503;
		const { tea } = await asking({ address, form: "json", base: BASE });
		await alertsOf(tea, ({ trouble }) => trouble === "503", "what is in the way");
		assert.equal(got.length, 1);
		answers = 200;
		await dueNow(tea);
		await alertsOf(tea, ({ trouble }) => trouble === "", "nothing in the way");
		assert.equal(got.length, 2);
		assert.equal(JSON.parse(got[1]!.body).title, "Tea: Green asks you something");
		// The answer's own words are nobody's to read.
		answers = 404;
		await assert.rejects(
			coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.testAlert({}, ctx)),
			(error: Error) => /404/.test(error.message) && !/secret/.test(error.message),
		);
		assert.equal((await alertsOf(tea, () => true, "it")).trouble, "404");
		// Nor does it lead anywhere else.
		answers = 302;
		await assert.rejects(
			coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.testAlert({}, ctx)),
			/302/,
		);
		assert.ok(got.every(({ path }) => path === "/hidden-topic"));
	});

	it("is nobody's business while it is Private, nor for who chose other things", async () => {
		const model = await modelAnswering(world, [ASK, "I asked.", ASK, "I asked again."]);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await set(tea, { address, form: "ntfy" });
		const thread = await newSession(world, tea.place, "Mine", { model });
		await setPrivate(world, thread, true);
		await say(world, thread, "Ask me");
		await saidIn(world, thread, (text) => text.includes("I asked."), "its question");
		await notesOf(world, world.owner, tea, ([note]) => note?.asking === true, "it noted");
		assert.deepEqual(await noticesOf(tea, () => true, "no notice"), []);

		await setPrivate(world, thread, false);
		await set(tea, { events: ["done"] });
		await say(world, thread, "Ask me again");
		await notesOf(world, world.owner, tea, ([note]) => note?.line.includes("again") === true, "it noted");
		assert.deepEqual(await noticesOf(tea, () => true, "no notice"), []);
		assert.deepEqual(got, []);
	});
});

it("tells of a thread that failed, of the coordinator's own question, and of one that is done where wanted", async () => {
	const model = await modelAnswering(world, ["All green."]);
	const tea = await coordinatorAnswering(world, [ASK, "I asked.", "Heard."]);
	await set(tea, { events: ["asks", "fails", "done"] });
	await say(world, tea.session, "Ask me");
	const [own] = await noticesOf(tea, ({ length }) => length === 1, "its question");
	assert.deepEqual([own!.event, own!.session], ["asks", tea.session]);

	await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title: "Green", brief: "Write", model }, ctx));
	const [done] = await noticesOf(tea, ({ length }) => length === 2, "it done");
	assert.deepEqual([done!.event, done!.name, done!.text], ["done", "Green", "All green."]);

	const thread = done!.session;
	const run = { run: 99, outcome: "failed" as const, text: "No answer from the model.", said: [], asks: [] };
	const times = { endedAt: epochNow(), before: NO_TIME };
	await reportingAs(world, tea, thread, (ref, ctx) => ref.ended({ ...run, ...times, work: true, news: true }, ctx));
	const [failed] = await noticesOf(tea, ({ length }) => length === 3, "its failure");
	assert.deepEqual([failed!.event, failed!.session, failed!.text], ["fails", thread, "No answer from the model."]);
});

it("tells of one that is done with what a person asked of it themselves", async () => {
	const model = await modelAnswering(world, ["Hi there."]);
	const tea = await coordinatorAnswering(world, ["Hi."]);
	await set(tea, { events: ["done"] });
	const thread = await newSession(world, tea.place, "Mine", { model });
	await say(world, thread, "Hello");
	const [done] = await noticesOf(tea, ({ length }) => length === 1, "it done");
	assert.deepEqual([done!.event, done!.session, done!.text], ["done", thread, "Hi there."]);
});

describe("where alerts go", () => {
	it("is set by people who may, and never shown whole", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		await set(tea, { address, form: "ntfy" });
		const shown = await alertsOf(tea, ({ to }) => to !== "", "the address");
		assert.deepEqual(shown, {
			events: ["asks", "fails", "review"],
			to: new URL(address).host,
			trouble: "",
		});
		await coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.testAlert({}, ctx));
		assert.match(String(got[0]!.headers.title), /^Tea: /);

		const helper = await person(world.t, { name: "Pa", in: [tea.place], role: "participant" }, context);
		await coordinating(world, helper, tea, async (ref) => assert.equal(withTicks(ref, "configure"), undefined));
		await assert.rejects(
			coordinating(world, world.owner, tea, async (ref, ctx) => {
				const configure = withTicks(ref, "configure")!;
				await configure.setAlerts({ address: "ntfy.sh/tea" }, ctx);
			}),
			/address/,
		);
		// A name may lead inside, too: whoever may go there may have it so.
		await set(tea, { address: "https://pi.example/x" });
		assert.equal((await settingOf(tea)).isAnywhere, true);
		await set(tea, { address: "" });
		await alertsOf(tea, ({ to }) => to === "", "none");
		assert.equal((await settingOf(tea)).isAnywhere, false);
		await assert.rejects(
			coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.testAlert({}, ctx)),
			/no address/,
		);
	});

	it("may be inside the server's own network only for who may use its computer", async () => {
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const editor = await person(world.t, { name: "Ed", in: [tea.place], role: "editor" }, context);
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: tea.place }), "hide")!;
			await place.hideThing({ thing: await thisMachine(world), shown: false }, ctx);
		});
		await set(tea, { address: "https://hooks.slack.com/services/x" }, editor);
		await alertsOf(tea, ({ to }) => to === "hooks.slack.com", "it");
		assert.equal((await settingOf(tea)).isAnywhere, false);
		await assert.rejects(set(tea, { address }, editor));
		await assert.rejects(set(tea, { address: "https://localhost/x" }, editor));
	});

	it("is nothing to a guest of one thread, who sees no notices either", async () => {
		const { tea, thread } = await asking();
		await noticesOf(tea, ({ length }) => length === 1, "the notice");
		const guest = await person(world.t, { name: "Gu", in: [thread], role: "editor" }, context);
		await coordinating(world, guest, { ...tea, place: thread }, async (ref, ctx) => {
			const read = withTicks(ref, "read")!;
			assert.equal(await until(read.alerts, () => true, ctx), null);
			assert.deepEqual(await until(read.notices, () => true, ctx), []);
			const configure = withTicks(ref, "configure");
			if (configure !== undefined) {
				await assert.rejects(configure.setAlerts({ address: "https://ntfy.sh/x" }, ctx), /workspace/);
				await assert.rejects(configure.testAlert({}, ctx), /workspace/);
			}
		});
	});
});

it("is no longer sent of a question that was answered meanwhile", async () => {
	answers = 503;
	const { tea } = await asking({ address, form: "json" });
	await alertsOf(tea, ({ trouble }) => trouble === "503", "what is in the way");
	const [asked] = await questionsFor(world, world.owner);
	await as(world, world.owner, async (ctx) => {
		await withTicks(await ctx.get(Request, { request: asked!.request }), "respond")!.answer(
			{ answer: { text: "Yes" } },
			ctx,
		);
	});
	answers = 200;
	await dueNow(tea);
	await eventually(async () => (await waitingOf(tea)) === 0, "nothing waiting");
	assert.equal(got.length, 1);
});

/** "Green" once it failed while the service was away. */
async function failing(...more: readonly string[]) {
	answers = 503;
	const model = await modelAnswering(world, ["All green.", ...more]);
	const tea = await coordinatorAnswering(world, ["Heard."]);
	await set(tea, { address, form: "json" });
	const started = await coordinatingAs(world, tea, (ref, ctx) =>
		ref.start({ title: "Green", brief: "Write", model }, ctx),
	);
	const thread = started.thread!;
	await notesOf(world, world.owner, tea, ([note]) => note?.line === "All green.", "it done");
	const run = { run: 99, outcome: "failed" as const, text: "No answer.", said: [], asks: [], work: true, news: true };
	await reportingAs(world, tea, thread, (ref, ctx) =>
		ref.ended({ ...run, endedAt: epochNow(), before: NO_TIME }, ctx),
	);
	await alertsOf(tea, ({ trouble }) => trouble === "503", "what is in the way");
	return { tea, thread };
}

/** Has what waits be tried again, and nothing be sent then. */
async function sentNoMore(tea: Tea) {
	answers = 200;
	await dueNow(tea);
	await eventually(async () => (await waitingOf(tea)) === 0, "nothing waiting");
	assert.equal(got.length, 1);
}

it("is no longer sent of a failure once its thread is resolved", async () => {
	const { tea, thread } = await failing();
	await coordinating(world, world.owner, tea, (ref, ctx) =>
		withTicks(ref, "mark")!.setResolved({ thread, resolved: true }, ctx),
	);
	await sentNoMore(tea);
});

it("is no longer sent of a failure its thread went on after", async () => {
	const { tea, thread } = await failing("Mended.");
	await say(world, thread, "Try again");
	await notesOf(world, world.owner, tea, ([note]) => note?.line === "Mended.", "it mended");
	await sentNoMore(tea);
});

it("is no longer sent once people don't want to hear of its kind", async () => {
	const { tea } = await failing();
	await set(tea, { events: ["asks"] });
	await sentNoMore(tea);
});

it("is no longer sent of a thread made Private or gone meanwhile", async () => {
	answers = 503;
	const { tea, thread } = await asking({ address, form: "ntfy" });
	await alertsOf(tea, ({ trouble }) => trouble === "503", "what is in the way");
	await setPrivate(world, thread, true);
	answers = 200;
	await dueNow(tea);
	await eventually(async () => (await waitingOf(tea)) === 0, "nothing waiting");
	assert.equal(got.length, 1);
});

it("is told of a message that waits for people as long as it does", async () => {
	answers = 503;
	const tea = await coordinatorAnswering(world, ["Heard."]);
	await set(tea, { address, form: "json" });
	const again = async (count: number) => {
		await dueNow(tea);
		await eventually(async () => got.length === count, `alert ${count}`);
	};
	await coordinatingAs(world, tea, (ref, ctx) => ref.write({ project: "Shop", message: "What is tea?" }, ctx));
	await alertsOf(tea, ({ trouble }) => trouble === "503", "what is in the way");
	assert.equal(got.length, 1);
	await again(2);
	assert.match(got[1]!.body, /What is tea\?/);
	await coordinating(world, world.owner, tea, async (ref, ctx) => {
		const [letter] = await until(withTicks(ref, "read")!.letters, ({ length }) => length === 1, ctx);
		await withTicks(ref, "configure")!.decideLetter({ id: letter!.id, to: "deny" }, ctx);
	});
	answers = 200;
	await dueNow(tea);
	await eventually(async () => (await waitingOf(tea)) === 0, "nothing waiting");
	assert.equal(got.length, 2);
});
