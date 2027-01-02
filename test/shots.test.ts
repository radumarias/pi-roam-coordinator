// The app in a browser on a real server with faux models, at desktop and phone width: a coordinator with threads that
// ask, work, are done and resolved. What a person does there goes through the page: a question answered in the overview,
// a thread opened, written to and resolved, and Back from each step. With `COORDINATOR_SHOTS` naming a folder it leaves
// screenshots there. Runs only with `CHROMIUM_BIN`.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	epochNow,
	type FolderPath,
	MyMarks,
	NO_TIME,
	type SessionId,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Browser,
	callAnswer,
	DESKTOP,
	ids,
	owner as machineOwner,
	type OpenedPage,
	openPage,
	PHONE,
	person,
	TEST_MODEL_PROVIDER,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type Advice, type AlertsShown, CoordinatedWorkspace, CoordinatorApp, type Proposal } from "../contract.ts";
import { FollowStore } from "../follow-store.ts";
import { LetterStore } from "../letter-store.ts";
import { coordinatorPlugin } from "../plugin.ts";
import { PullStore } from "../pull-store.ts";
import { ghAnswers } from "./gh.ts";
import { git, testRepo } from "./repo.ts";
import {
	alertsFor,
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	eventually,
	folderIt,
	limitTo,
	makePlace,
	modelAnswering,
	modelOf,
	moving,
	newSession,
	notesOf,
	noticesFor,
	pluginCopy,
	questionsFor,
	reportingAs,
	saidIn,
	say,
	script,
	sessionsIn,
	startOn,
	steering,
	type Tea,
	TOOLS,
	teaAt,
	thisMachine,
	type World,
	worldOf,
} from "./world.ts";

const SHOTS = process.env.COORDINATOR_SHOTS;

const BROWSER = { timeout: 60_000, skip: process.env.CHROMIUM_BIN === undefined ? "no CHROMIUM_BIN" : false };

/** The app's tile on Home. */
const TILE = `[data-app-tile="${coordinatorPlugin.id("tile")}"]`;

let plugin: string;
let page: OpenedPage;

beforeEach(async () => {
	plugin = await pluginCopy();
});

afterEach(async () => {
	const { errors } = page.browser;
	await page.close(context);
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

/** Opens a page as the owner at `viewport`, in `colorScheme`; the world of its server. */
async function opened(viewport: Viewport, colorScheme: "light" | "dark" = "light", more: readonly string[] = []) {
	page = await openPage(
		{ plugins: [plugin, TEST_MODEL_PROVIDER, ...more], as: machineOwner, viewport, colorScheme },
		context,
	);
	return worldOf(page.server);
}

const shown = (selector: string) =>
	`document.querySelector(${JSON.stringify(selector)})?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) === true`;

/** A coordinator whose threads ask, work, are done and resolved. */
async function busy(world: World): Promise<Tea & { readonly black: SessionId; readonly green: SessionId }> {
	const green = await modelAnswering(world, [
		script(
			"return await tools.pi__markdown_documents__document__make({ name: 'Green tea', markdown: '# Green tea\\n\\nHeat water to 70-80 °C. Use 2-3 g of leaves per cup. Steep for 2-3 minutes.' });",
		),
		"The green tea note is written, with the three lines.\n\nIt is the document **Green tea**.",
		"Lemon is in the note now.",
	]);
	const black = await modelAnswering(world, [
		script(
			"return await tools.pi__things__workspace__ask({ question: 'Which black tea strength do you prefer?', choices: ['Light (recommended)', 'Strong'], why: 'The note names one amount of leaves.' });",
		),
		"I asked how strong it should be.",
		"The black tea note is written: 2 g, three minutes.",
	]);
	const slow = await modelAnswering(world, [callAnswer("bash", { command: "sleep 240" })]);
	const start = (title: string, brief: string, model: object) =>
		`${TOOLS}start({ title: '${title}', brief: '${brief}', words: 'Notes on green and black tea, and check the shop prices', model: ${JSON.stringify(model)} })`;
	const tea = await coordinatorAnswering(
		world,
		[
			script(
				`return await Promise.all([${start("Write the green tea note", "Write it", green)}, ` +
					`${start("Write the black tea note", "Ask how strong, then write it", black)}, ` +
					`${start("Compare the shop prices", "Compare them", slow)}]);`,
			),
			"Three threads are on it: the green tea note, the black tea note and the shop prices. The black tea one will ask you how strong you like it.",
			"The green tea note is done: the document **Green tea** has the three lines. The black tea note waits for your answer beside this chat.",
		],
		{ goal: "Short brewing notes for the kitchen wall, one per tea" },
	);
	const old = await newSession(world, tea.place, "Pick a font for the wall", {
		model: await modelAnswering(world, ["Set in the serif you liked."]),
	});
	await say(world, old, "Pick a font");
	await notesOf(world, world.owner, tea, ([note]) => (note?.line ?? "") !== "", "the old thread");
	await coordinating(world, world.owner, tea, (ref, ctx) =>
		withTicks(ref, "mark")!.setResolved({ thread: old, resolved: true }, ctx),
	);
	// Read: a resolved thread nobody looked into yet still counts as new.
	await as(world, world.owner, async (ctx) => {
		const marks = await ctx.get(MyMarks, {});
		await marks.set({ workspace: old, row: old, mark: ReadAt.name, value: Date.now() }, ctx);
	});
	await say(world, tea.session, "Notes on green and black tea, and check the shop prices");
	await questionsFor(world, world.owner);
	await saidIn(world, tea.session, (text) => text.includes("The green tea note is done"), "the report");
	const sessions = await sessionsIn(world, world.owner, tea.place, (names) => names.length === 5, "the threads");
	return {
		...tea,
		black: sessions.get("Write the black tea note")!,
		green: sessions.get("Write the green tea note")!,
	};
}

/** Goes back from the opened `thread` by the bar above it, named by the list, whose row has the focus then. */
async function backToThreads(b: Browser, thread: SessionId): Promise<void> {
	const back = `[data-coordinator-thread="${thread}"] [data-coordinator-back]`;
	await b.wait(shown(back));
	assert.equal(await b.text(back), "Threads");
	await b.click(back);
	await b.wait(shown("[data-coordinator-overview]"));
	await b.wait(
		`document.activeElement?.closest("[data-coordinator-thread-row]")?.dataset.coordinatorThreadRow === "${thread}"`,
	);
}

describe("the app", () => {
	it("answers a question in the overview, opens, steers and resolves a thread, and goes Back", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await busy(world);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown(`[data-coordinator-group="waiting"] [data-coordinator-request]`));
		await b.wait(shown(`[data-transcript-session="${tea.session}"]`));
		await b.wait(`document.querySelector("[data-coordinator-waiting]")?.dataset.coordinatorWaiting === "1"`);
		await b.settled("[data-coordinator-request]");
		await b.wait(shown(`[data-coordinator-report="${tea.green}"] [data-coordinator-made]`));
		await shot(b, "1-desktop");
		const groups = await b.evaluate<string[]>(
			`[...document.querySelectorAll("[data-coordinator-group]")].map((group) => group.dataset.coordinatorGroup)`,
		);
		assert.deepEqual(groups, ["waiting", "working", "unread", "resolved"]);

		await b.evaluate(
			`[...document.querySelectorAll("[data-coordinator-request] [role=radio], [data-coordinator-request] input[type=radio]")][0].click()`,
		);
		await b.click("[data-coordinator-request] button[type=submit]");
		await saidIn(world, tea.black, (text) => text.includes("2 g, three minutes"), "the answer taken up");
		await b.wait(`document.querySelector("[data-coordinator-waiting]") === null`);

		await b.click(`[data-coordinator-thread-row="${tea.green}"] a`);
		await b.wait(shown(`[data-coordinator-thread="${tea.green}"] [data-composer]`));
		await b.settled(`[data-coordinator-thread="${tea.green}"]`);
		await shot(b, "2-desktop-thread");
		await b.type(
			`[data-coordinator-thread="${tea.green}"] [data-composer] [contenteditable], [data-coordinator-thread="${tea.green}"] textarea`,
			"Add lemon",
		);
		await b.enter();
		await saidIn(world, tea.green, (text) => text.includes("Lemon is in the note now."), "the thread's answer");
		await b.click("[data-coordinator-resolve]");
		await b.wait(`document.querySelector("[data-coordinator-resolve]")?.dataset.coordinatorResolve === "resolved"`);
		await b.click("[data-coordinator-close]");
		await b.wait(shown("[data-coordinator-overview]"));
		await b.click("[data-coordinator-fold]");
		await b.wait(shown(`[data-coordinator-group="resolved"] [data-coordinator-thread-row="${tea.green}"]`));
		await shot(b, "3-desktop-resolved");

		await b.click(`[data-coordinator-tab="context"]`);
		await b.wait(shown("[data-coordinator-result]"));
		await shot(b, "4-desktop-context");
		await b.click("[data-coordinator-result]");
		await b.wait(`document.body.textContent.includes("Steep for 2-3 minutes")`);
		await shot(b, "5-desktop-document");
		await b.back();
		await b.wait(shown("[data-coordinator-result]"));

		await b.click("[data-coordinator-new]");
		await b.wait(shown(`[data-coordinator-screen] textarea, [data-coordinator-screen] [contenteditable]`));
		await shot(b, "6-desktop-new");
		await b.back();
		await b.click("[data-coordinator-set-up]");
		await b.wait(shown("[data-coordinator-settings-screen]"));
		await b.settled("[data-coordinator-settings-screen]");
		await shot(b, "7-desktop-settings");
		await b.back();
		await b.wait(shown("[data-coordinator-result]"));
	});

	it("is three tabs on a phone, a thread filling the screen", BROWSER, async () => {
		const world = await opened(PHONE);
		const tea = await busy(world);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown(`[data-transcript-session="${tea.session}"] [data-composer]`));
		await b.wait(`document.querySelector("[data-coordinator-waiting]")?.dataset.coordinatorWaiting === "1"`);
		await b.settled("[data-composer]");
		await shot(b, "11-phone-chat");
		await b.click(`[data-coordinator-tab="threads"]`);
		await b.wait(shown("[data-coordinator-request]"));
		await b.settled("[data-coordinator-request]");
		await shot(b, "12-phone-threads");
		await b.click(`[data-coordinator-thread-row="${tea.green}"] a`);
		await b.wait(shown(`[data-coordinator-thread="${tea.green}"] [data-composer]`));
		await b.settled("[data-composer]");
		assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-title]") === null`), true);
		await shot(b, "13-phone-thread");
		await backToThreads(b, tea.green);
		await b.click(`[data-coordinator-thread-row="${tea.green}"] a`);
		await b.wait(shown(`[data-coordinator-thread="${tea.green}"] [data-composer]`));
		await b.back();
		await b.wait(shown("[data-coordinator-request]"));
		await b.click(`[data-coordinator-tab="context"]`);
		await b.wait(shown("[data-coordinator-result]"));
		await shot(b, "14-phone-context");
		await page.open(`/?app=${CoordinatorApp}`);
		await b.wait(shown("[data-coordinator-waits]"));
		await shot(b, "15-phone-home");
	});

	it("lists the coordinators at home, makes one there, and is on Home as a tile", BROWSER, async () => {
		const world = await opened(DESKTOP, "dark");
		const tea = await busy(world);
		const b = page.browser;
		await page.open("/");
		await b.wait(shown(TILE));
		await b.settled(TILE);
		await shot(b, "21-home-tile");
		await b.click(TILE);
		await b.wait(shown(`[data-coordinator-place="${tea.place}"] [data-coordinator-waits="1"]`));
		await b.wait(shown(`[data-coordinator-place="${tea.place}"] [data-coordinator-works="1"]`));
		await b.settled("[data-coordinator-make-new]");
		await shot(b, "22-list-dark");
		await b.click("[data-coordinator-make-new]");
		await b.wait(shown("[data-coordinator-make]"));
		await b.type("[data-coordinator-make] textarea", "A garden plan");
		// "Scratch folder" alone would say that each thread gets its own.
		await b.wait(
			`document.querySelector("[data-coordinator-make]").textContent.includes("threads it starts share the coordinator's folder")`,
		);
		await b.settled("[data-coordinator-make]");
		await shot(b, "23-make-dark");
		await b.click("[data-things-make-go]");
		await b.wait(shown("[data-coordinator-no-threads]"));
		await b.wait(shown("[data-coordinator-screen] [data-composer]"));
		await b.wait(shown("[data-coordinator-first]"));
		await shot(b, "24-new-dark");
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown("[data-coordinator-request]"));
		await b.settled("[data-coordinator-request]");
		await shot(b, "25-desktop-dark");
	});

	it("makes a coordinator with the model its form shows, or another one picked there", BROWSER, async () => {
		const world = await opened(DESKTOP);
		// Offered, but none is set for new sessions: this is where a coordinator had none.
		const first = await modelAnswering(world, ["Hi."]);
		const b = page.browser;
		const picker = "[data-coordinator-make] [data-providers-model-trigger]";
		const makeOne = async (pick?: ModelChoice) => {
			await page.open("/");
			await b.click(TILE);
			await b.click("[data-coordinator-make-new]");
			await b.wait(shown(`${picker}:not([disabled])`));
			if (pick !== undefined) {
				await b.click(picker);
				await b.click(`[data-providers-group="${pick.provider}"] [data-providers-model="${pick.model}"]`);
			}
			await b.settled("[data-coordinator-make]");
			await shot(b, pick === undefined ? "80-make-model" : "81-make-model-picked");
			await b.click("[data-things-make-go]");
			await b.wait(shown("[data-coordinator-screen] [data-composer]"));
			const place = (await b.evaluate<string>("location.pathname")).split("/").at(-1)!;
			const tea = await teaAt(world, ids.workspace(place));
			const { model } = await world.t.host.root((ctx) => nearestDefaults(tea.place, ctx), context);
			return [(await modelOf(world, tea.session))?.provider, model?.provider];
		};
		// Nobody chose it: threads take the coordinator's, also once that is another.
		assert.deepEqual(await makeOne(), [first.provider, undefined]);
		// Set for new sessions: the form begins with it, and a pick goes before it.
		const second = await modelAnswering(world, ["Hi."]);
		await startOn(world, second);
		assert.deepEqual(await makeOne(), [second.provider, second.provider]);
		assert.deepEqual(await makeOne(first), [first.provider, first.provider]);
		// What is set is gone: it is for the person to choose another.
		await startOn(world, { ...second, model: ids.model("gone") });
		await page.open(`/?app=${CoordinatorApp}`);
		await b.click("[data-coordinator-make-new]");
		await b.wait(`document.body.textContent.includes("gone isn't offered here any more. Choose another model.")`);
		assert.equal(await b.evaluate(`document.querySelector("[data-things-make-go]").disabled`), true);
	});

	it("keeps instructions and notes in the settings", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.click("[data-coordinator-instructions-write]");
		await b.wait(shown("[data-instructions-editor]"));
		// Left empty, they don't open by themselves over the Coordinator's settings.
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.wait(shown("[data-coordinator-instructions]"));
		assert.equal(await b.evaluate(`document.querySelector("[data-instructions-editor]") === null`), true);
		await b.click("[data-coordinator-instructions]");
		await b.type("[data-instructions-editor]", "Write the tests first.");
		await b.wait(`document.querySelector("[data-instructions-saving='saved']") !== null`);
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.wait(`document.querySelector("[data-coordinator-instructions]")?.textContent.includes("tests first")`);
		assert.match(
			await as(world, world.owner, async (ctx) => {
				const things = await ctx.get(ThingsList, {
					workspace: tea.place,
					kind: InstructionsKind.name,
					from: "here",
				});
				const { rows } = await until(things.list, ({ rows }) => rows.length > 0, within("the instructions", ctx));
				return rows.map(({ name }) => name).join();
			}),
			/^Instructions$/,
		);

		await b.click("[data-coordinator-memory-add]");
		await b.type(`[data-coordinator-memory-field="name"]`, "Leaves");
		await b.type(`[data-coordinator-memory-field="summary"]`, "Where the tea is from");
		await b.type(`[data-coordinator-memory-field="text"]`, "From Assam, second flush.");
		await shot(b, "61-memory-add");
		await b.click("[data-coordinator-memory-save]");
		await b.wait(shown(`[data-coordinator-memory-note="Leaves"]`));
		await b.settled("[data-coordinator-settings-screen]");
		await shot(b, "62-memory-settings");
		await b.click(`[data-coordinator-memory-note="Leaves"]`);
		await b.wait(`document.querySelector("[data-coordinator-memory-field='text']")?.value.includes("Assam")`);
		await b.type(`[data-coordinator-memory-field="summary"]`, " and when");
		await b.click("[data-coordinator-memory-save]");
		await b.wait(
			`document.querySelector("[data-coordinator-memory-note='Leaves']")?.textContent.includes("from and when")`,
		);
		await b.click(`[data-coordinator-memory-note="Leaves"]`);
		await b.wait(shown(`[data-coordinator-memory-field="text"]`));
		// One dropped while someone writes in it leaves them what they typed.
		await coordinating(world, world.owner, tea, async (ref, ctx) => {
			const { version } = await withTicks(ref, "read")!.recall({ name: "Leaves" }, ctx);
			await withTicks(ref, "configure")!.forget({ name: "Leaves", version }, ctx);
			await withTicks(ref, "configure")!.remember({ name: "Cups", summary: "Which", text: "Blue ones." }, ctx);
		});
		await b.wait(`document.querySelector("[data-coordinator-memory-note='Leaves']") === null`);
		await b.type(`[data-coordinator-memory-field="text"]`, " Picked in June.");
		await b.click("[data-coordinator-memory-save]");
		await b.wait(`document.body.textContent.includes("dropped this note meanwhile")`);
		assert.match(
			await b.evaluate<string>(`document.querySelector("[data-coordinator-memory-field='text']").value`),
			/June/,
		);
		await b.back();
		await b.click(`[data-coordinator-memory-note="Cups"]`);
		await b.click("[data-coordinator-memory-forget]");
		await b.click("[data-coordinator-memory-forgets] button:last-of-type");
		await b.wait(`document.querySelector("[data-coordinator-memory-note]") === null`);
	});

	it("sets a schedule in the settings, changes it and drops it", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const b = page.browser;
		const row = `[data-coordinator-schedule]`;
		const field = (name: string) => `[data-coordinator-schedule-field="${name}"]`;
		const says = (text: string) => `document.querySelector("${row}")?.textContent.includes(${JSON.stringify(text)})`;
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.click("[data-coordinator-schedule-add]");
		await b.type(field("title"), "Check the leaves");
		await b.type(field("brief"), "See if they are still fresh.");
		assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-schedule-save]").disabled`), false);
		await b.settled(field("brief"));
		await shot(b, "69-schedule-add");
		await b.click("[data-coordinator-schedule-save]");
		await b.wait(says("Weekdays at 09:00"));
		await b.settled("[data-coordinator-settings-screen]");
		await shot(b, "70-schedules");

		await b.click(row);
		await b.wait(`document.querySelector('${field("brief")}')?.value.includes("still fresh")`);
		await b.click(`[data-coordinator-schedule-day="6"]`);
		await b.type(field("at"), "x");
		await b.wait(`document.querySelector("[data-coordinator-schedule-save]").disabled`);
		await emptied(b, field("at"));
		await b.type(field("at"), "7:30");
		await b.click("[data-coordinator-schedule-save]");
		await b.wait(says("07:30"));
		await b.wait(says("Sat"));
		const [kept] = await coordinating(world, world.owner, tea, (ref, ctx) =>
			until(withTicks(ref, "read")!.schedules, ({ length }) => length === 1, within("the schedule", ctx)),
		);
		assert.deepEqual(kept!.when, { every: "week", on: [1, 2, 3, 4, 5, 6], at: "07:30" });
		assert.equal(kept!.zone, await b.evaluate(`Intl.DateTimeFormat().resolvedOptions().timeZone`));

		// As it is, it is saved, too.
		await b.click(row);
		await b.click("[data-coordinator-schedule-save]");
		await b.wait(`document.querySelector("[data-coordinator-schedule-save]") === null`);
		await b.click(row);
		await b.click("[data-coordinator-schedule-on]");
		await b.click("[data-coordinator-schedule-save]");
		await b.wait(says("Off"));
		await b.click(row);
		await b.click("[data-coordinator-schedule-drop]");
		await b.click("[data-coordinator-schedule-drops] button:last-of-type");
		await b.wait(`document.querySelector("${row}") === null`);
	});

	it("sets who is told of what, and tells of it in a browser nobody looks at", BROWSER, async () => {
		const got: string[] = [];
		const service = createServer((request, response) => {
			got.push(String(request.headers.title));
			request.resume();
			response.end();
		});
		service.listen(0, "127.0.0.1");
		await once(service, "listening");
		try {
			const world = await opened(DESKTOP);
			const ask = script(
				`return await tools.pi__things__workspace__ask({ question: 'Oak?', choices: ['Yes', 'No'] });`,
			);
			const start = async (title: string) => {
				const model = await modelAnswering(world, [ask, "I asked."]);
				await coordinatingAs(world, tea, (ref, ctx) => ref.start({ title, brief: "Ask", model }, ctx));
			};
			const tea = await coordinatorAnswering(world, ["Hi."]);
			const b = page.browser;
			const alerts = (test: (now: AlertsShown) => boolean, what: string) => alertsFor(world, tea, test, what);
			await page.open(`/at/w/${tea.place}`);
			await b.click("[data-coordinator-goal-link]");
			await b.click(`[data-coordinator-alert-event="done"]`);
			await alerts(({ events }) => events.length === 4, "one more event");
			await b.click("[data-coordinator-alert-open]");
			await b.type("[data-coordinator-alert-address]", "tea");
			assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-alert-save]").disabled`), true);
			await emptied(b, "[data-coordinator-alert-address]");
			const { port } = service.address() as AddressInfo;
			await b.type("[data-coordinator-alert-address]", `http://127.0.0.1:${port}/tea`);
			await b.click("[data-coordinator-alert-form] button");
			await b.click(`[data-pick-option="ntfy"]`);
			await shot(b, "71-alert-address");
			await b.click("[data-coordinator-alert-save]");
			await alerts(({ to }) => to !== "", "the address");
			// The sheet, once gone, has the page back where it was, away from a button already scrolled to.
			await b.settled("[data-coordinator-settings-screen]");
			await b.click("[data-coordinator-alert-test]");
			await b.wait(`document.querySelector("[data-coordinator-alert-tested]") !== null`);
			assert.deepEqual(got, ["Tea: this is a test"]);

			// A browser that asks nobody, and a page nobody looks at.
			await b.evaluate(
				`(() => { window.told = []; window.Notification = class { static permission = "default"; static async requestPermission() { this.permission = "granted"; return "granted"; } constructor(title, options) { window.told.push({ title, ...options }); this.close = () => {}; window.last = this; } }; document.hasFocus = () => false; })()`,
			);
			await b.click("[data-coordinator-alerts-here]");
			await b.wait(
				`document.querySelector("[data-coordinator-alerts-here]").getAttribute("aria-checked") === "true"`,
			);
			await b.settled("[data-coordinator-settings-screen]");
			await shot(b, "72-alerts");
			await start("Green");
			await b.wait("window.told.length === 2");
			const [tried, told] = await b.evaluate<readonly { title: string; body: string }[]>("window.told");
			// Switched on, it shows that it can.
			assert.equal(tried!.title, "Alerts in this browser");
			assert.equal(told!.title, "Tea: Green asks you something");
			assert.match(told!.body, /Oak\?/);
			await b.evaluate("window.last.onclick()");
			await b.wait(`document.querySelector("[data-coordinator-settings-screen]") === null`);
			const thread = (await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 2, "it")).get(
				"Green",
			);
			await b.wait(`location.pathname.includes("${thread}")`);

			// Another tab is looked at: what is on the screen there is no alert here.
			await b.evaluate(
				`new Promise((held) => { void navigator.locks.request("radumarias.coordinator.looked-at", { mode: "shared" }, () => new Promise((free) => { window.free = free; held(); })); })`,
			);
			await start("Black");
			await noticesFor(world, world.owner, tea, ({ length }) => length === 2, "the second");
			// Time for the page to hear of it, too.
			await b.evaluate("new Promise((done) => setTimeout(done, 1000)).then(window.free)");
			await start("White");
			await b.wait("window.told.length === 3");
			assert.equal(await b.evaluate("window.told[2].title"), "Tea: White asks you something");
		} finally {
			service.close();
		}
	});

	it("pauses all work and has it go on", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const model = await modelAnswering(world, [callAnswer("bash", { command: "sleep 120" }), "Went on."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const start = (title: string) =>
			coordinatingAs(world, tea, (ref, ctx) => ref.start({ title, brief: "Write it", model }, ctx));
		const { thread } = await start("Green tea");
		await saidIn(world, thread!, (text) => text.includes("sleep 120"), "it at work");
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-pause]");
		await b.click("[data-coordinator-pauses] button:last-of-type");
		await b.wait(shown("[data-coordinator-paused]"));
		await start("Black tea");
		await b.wait(shown("[data-coordinator-queued]"));
		await b.settled("[data-coordinator-overview]");
		await shot(b, "64-paused");
		// Once all is stopped.
		await b.wait(shown('[data-coordinator-group="idle"]'));
		await b.click("[data-coordinator-resume]");
		await b.wait(shown("[data-coordinator-pause]"));
		await saidIn(world, thread!, (text) => text.includes("Went on."), "it going on");
	});

	it("gives the coordinator one model and new threads another", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const start = `return await ${TOOLS}start({ title: 'Green tea', brief: 'Write it' });`;
		const chief = await modelAnswering(world, [script(start), "Started.", "Heard."]);
		const small = await modelAnswering(world, ["Written."]);
		const tea = await coordinatorAnswering(world, ["Nobody asks me."]);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		// What is under the models never moves while they load: a click meant for it would miss.
		await b.evaluate(`(() => {
			window.tops = new Set();
			const look = () => {
				const row = document.querySelector("[data-coordinator-drafts]");
				if (row !== null) window.tops.add(Math.round(row.getBoundingClientRect().top));
				requestAnimationFrame(look);
			};
			look();
		})()`);
		await b.click("[data-coordinator-goal-link]");
		for (const part of ["own", "new"])
			await b.wait(shown(`[data-coordinator-model="${part}"] [data-providers-model-trigger]:not([disabled])`));
		await b.settled("[data-coordinator-settings-screen]");
		assert.equal(await b.evaluate("window.tops.size"), 1);
		const pick = async (part: string, { provider, model }: ModelChoice) => {
			await b.click(`[data-coordinator-model="${part}"] [data-providers-model-trigger]`);
			await b.click(`[data-providers-group="${provider}"] [data-providers-model="${model}"]`);
		};
		await pick("own", chief);
		await pick("new", small);
		const usedBy = (session: SessionId) =>
			steering(world, world.owner, session, async ({ agent }, ctx) => {
				const { rows } = await until(agent.settings, () => true, within("its choices", ctx));
				const main = rows.find(({ conversation }) => conversation === agent.main.value);
				return (main?.model ?? agent.model.value)?.provider;
			});
		await eventually(async () => (await usedBy(tea.session)) === chief.provider, "the coordinator's model");
		await b.settled("[data-coordinator-settings-screen]");
		await shot(b, "63-models");
		await say(world, tea.session, "Write a note on green tea");
		await saidIn(world, tea.session, (text) => text.includes("Heard."), "the report");
		const names = await sessionsIn(world, world.owner, tea.place, (all) => all.length === 2, "the thread");
		assert.equal(await usedBy(names.get("Green tea")!), small.provider);
		// With none of their own they take the coordinator's again.
		await b.click(`[data-coordinator-model="new"] [data-providers-model-trigger]`);
		await b.click("[data-providers-no-model]");
		await eventually(
			async () => (await world.t.host.root((ctx) => nearestDefaults(tea.place, ctx), context)).model === null,
			"no model set",
		);
	});

	it("sets how threads work on code, and shows one made ready, its branch and a folder kept", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const repo = await testRepo(world.t.home);
		const model = await modelAnswering(world, [callAnswer("bash", { command: "echo green > green.md" }), "Written."]);
		const start = `return await ${TOOLS}start({ title: 'Green tea', brief: 'Write it', model: ${JSON.stringify(model)} });`;
		const tea = await coordinatorAnswering(world, [script(start), "Started.", "Done."], { folder: repo.root });
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.wait(shown(`[data-coordinator-work="setup"]`));
		await b.type(`[data-coordinator-work="setup"]`, "sleep 5");
		await b.click("[data-coordinator-work-save]");
		await b.wait(`document.querySelector("[data-coordinator-work-save]") === null`);
		await b.settled("[data-coordinator-settings-screen]");
		await shot(b, "51-work-settings");
		await b.back();
		await say(world, tea.session, "Write it");
		await b.wait(shown(`[data-coordinator-group="working"] [data-coordinator-state="preparing"]`));
		await shot(b, "52-preparing");
		await b.wait(shown(`[data-coordinator-group="unread"] [data-coordinator-thread-row]`));
		await b.click("[data-coordinator-thread-row] a");
		await b.wait(shown("[data-coordinator-branch]"));
		assert.match(await b.text("[data-coordinator-branch]"), /thread\/green-tea-/);
		await b.settled("[data-composer]");
		await shot(b, "53-branch");
		const thread = (await sessionsIn(world, world.owner, tea.place, (names) => names.length === 2, "it")).get(
			"Green tea",
		)!;
		await backToThreads(b, thread);
		await moving(world, tea.place, (at, ctx) => at.archiveWorkspace({ workspace: thread, archived: true }, ctx));
		await b.wait(shown("[data-coordinator-kept]"));
		assert.match(await b.text("[data-coordinator-kept]"), /Green tea[\s\S]*\.pi-coordinator/);
		await shot(b, "54-kept");
	});

	it("shows threads' pull requests with how they stand, and what keeps them from showing", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const model = await modelAnswering(world, ["Written."]);
		const states = {
			"Fix the price list": { state: "failed", failed: 2 },
			"Add a green tea page": { state: "approved", failed: 0 },
			"Speed up the search": { state: "landing", failed: 0 },
			"Try a darker theme": { state: "draft", failed: 0 },
		} as const;
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const names = Object.keys(states) as (keyof typeof states)[];
		for (const [at, name] of names.entries()) {
			const session = await newSession(world, tea.place, name, { model });
			await say(world, session, name);
			await saidIn(world, session, (text) => text.includes("Written."), "its answer");
			await world.t.host.root(async (ctx) => {
				const store = await ctx.get(PullStore, {});
				const { coordinator } = tea;
				const [id, asked, number] = [`f${at}`, epochNow(), 12 + at];
				await store.ask({ id, coordinator, session, at: asked, opened: false }, ctx);
				const NOWHERE = { commit: "", head: "", remote: "" };
				const pull = {
					number,
					url: `https://github.com/ann/tea/pull/${number}`,
					title: name,
					...states[name],
					...NOWHERE,
				};
				await store.answered({ id, asked, pull, next: NO_TIME }, ctx);
				await store.later({ id, asked, next: NO_TIME, trouble: "signedOut" }, ctx);
				if (at === 0) {
					const told = {
						commit: "c3",
						failed: ["build"],
						conflict: false,
						broken: ["build"],
						tries: 3,
						heard: [],
						aside: [],
					};
					const stuck = {
						told,
						waits: null,
						looked: "",
						isStuck: true,
						others: 2,
						givenAt: NO_TIME,
						doneAt: NO_TIME,
					};
					await (await ctx.get(FollowStore, {})).keep({ ...stuck, id, coordinator, session, url: pull.url }, ctx);
				}
			}, context);
		}
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown(`[data-coordinator-group="waiting"] [data-coordinator-stuck]`));
		assert.match(await b.text(`[data-coordinator-group="ready"]`), /Ready for review[\s\S]*PR #13[\s\S]*Approved/);
		const waits = await b.text(`[data-coordinator-group="waiting"]`);
		assert.match(
			waits,
			/PR #12[\s\S]*2 checks failed[\s\S]*Needs you: tried several times[\s\S]*2 comments not passed on/,
		);
		assert.match(await b.text(`[data-coordinator-group="landing"]`), /PR #14/);
		assert.match(await b.text(`[data-coordinator-group="unread"]`), /PR #15[\s\S]*Draft/);
		await b.wait(
			`document.querySelector("[data-coordinator-pull=approved] a").href === "https://github.com/ann/tea/pull/13"`,
		);
		await b.settled("[data-coordinator-overview]");
		// In line with the thread's name.
		const start = (of: string) =>
			`document.querySelector("[data-coordinator-group=ready] " + ${JSON.stringify(of)}).getBoundingClientRect().left`;
		await b.wait(`Math.abs(${start("[data-coordinator-pull] a")} - ${start("a[href] span + span")}) < 1`);
		await shot(b, "56-pulls");
		await b.click("[data-coordinator-goal-link]");
		await b.wait(shown("[data-coordinator-gh]"));
		assert.match(await b.text("[data-coordinator-gh]"), /gh auth login/);
		await b.click("[data-coordinator-drafts]");
		await b.wait(`document.querySelector("[data-coordinator-drafts]").getAttribute("aria-checked") === "true"`);
		await b.click("[data-coordinator-follows]");
		await b.wait(`document.querySelector("[data-coordinator-follows]").getAttribute("aria-checked") === "false"`);
		await b.evaluate(`document.querySelector("[data-coordinator-gh]").scrollIntoView({ block: "end" })`);
		await b.settled("[data-coordinator-settings-screen]");
		await shot(b, "57-pull-settings");
	});

	it("says that a session moved in is new, and unfolds what was done in it", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const model = await modelAnswering(world, ["The three prices are in the table."]);
		const tea = await coordinatorAnswering(world, ["Heard."]);
		const session = await newSession(world, world.pi, "Shop prices", { model });
		await say(world, session, "Compare the shop prices");
		await saidIn(world, session, (text) => text.includes("The three prices"), "its answer");
		await moving(world, world.pi, (at, ctx) => at.moveWorkspace({ workspace: session, to: tea.place }, ctx));
		// Its next run's end has it told now, not in a minute.
		await say(world, session, "Thanks");
		await saidIn(world, tea.session, (text) => text.includes("is new here"), "the first report");
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown("[data-coordinator-report]"));
		assert.match(await b.text("[data-coordinator-report]"), /New here/);
		await b.click("[data-coordinator-report] button");
		await b.wait(`document.querySelector("[data-coordinator-report]").textContent.includes("The three prices")`);
		await b.settled("[data-coordinator-report]");
		await shot(b, "99-new-here");
	});

	it("marks a report that needs nothing, which the coordinator didn't answer", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const model = await modelAnswering(world, [
			script(`return await ${TOOLS}quiet({});`),
			"The three prices are in the table.\n\nNothing is missing.",
		]);
		const title = "Compare the shop prices";
		const start = `return await ${TOOLS}start({ title: "${title}", brief: "Compare them", model: ${JSON.stringify(model)} });`;
		const tea = await coordinatorAnswering(world, [script(start), "One thread is on it."]);
		await say(world, tea.session, title);
		await saidIn(world, tea.session, (text) => text.includes("The three prices"), "the report");
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown("[data-coordinator-report]"));
		assert.match(await b.text("[data-coordinator-report]"), /The three prices are in the table\.\s*Needs nothing/);
		await b.settled("[data-coordinator-report]");
		await shot(b, "60-quiet-report");
	});

	it(
		"lists what the coordinator suggests, to start or dismiss, and has a thread that only reads write",
		BROWSER,
		async () => {
			const world = await opened(DESKTOP);
			const model = await modelAnswering(world, ["Looked.", "Looked.", "Looked."]);
			const tea = await coordinatorAnswering(world, ["Here are four.", "Heard.", "Heard.", "Heard."]);
			const names = [
				"Compare the shop prices",
				"Write the green tea note",
				"Pick a font",
				"Write the black tea note",
			];
			const { suggested } = await coordinatingAs(world, tea, (ref, ctx) => {
				const threads = names.map((title, at) => ({
					title,
					brief: `${title} for the shop`,
					model,
					readOnly: at === 0,
				}));
				return ref.suggest({ threads }, ctx);
			});
			const b = page.browser;
			await page.open(`/at/w/${tea.place}`);
			const left = (count: number) =>
				b.wait(`document.querySelectorAll("[data-coordinator-suggested]").length === ${count}`);
			await left(4);
			await b.settled("[data-coordinator-suggestions]");
			await shot(b, "66-suggested");
			await b.click(`[aria-label="Dismiss: Pick a font"]`);
			await left(3);
			await b.click(`[data-coordinator-suggest-start="${suggested[0]!.id}"]`);
			await left(2);
			await b.click("[data-coordinator-suggest-all]");
			await left(0);
			const threads = await sessionsIn(world, world.owner, tea.place, ({ length }) => length === 4, "the threads");
			const looks = threads.get(names[0]!)!;
			await b.wait(shown(`[data-coordinator-thread-row="${looks}"] [data-coordinator-only-reads]`));
			// Rows move as threads finish: a click in between would hit another, or none.
			await b.wait(
				`[...document.querySelectorAll("[data-coordinator-thread-row]")].filter((row) => row.textContent.includes("Looked.")).length === 3`,
			);
			await b.settled(`[data-coordinator-thread-row="${looks}"]`);
			await shot(b, "67-only-reads");
			await b.click(`[data-coordinator-thread-row="${looks}"] a`);
			await b.wait(shown("[data-coordinator-may-write]"));
			await b.settled("[data-composer]");
			await shot(b, "68-only-reads-thread");
			await b.click("[data-coordinator-may-write]");
			await b.wait(`document.querySelector("[data-coordinator-may-write]") === null`);
		},
	);

	it("lists what waits for room, and has who may put it first or take it out", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const model = await modelAnswering(world, [callAnswer("bash", { command: "sleep 240" })]);
		const names = ["Write the green tea note", "Write the black tea note", "Compare the shop prices", "Pick a font"];
		const tea = await coordinatorAnswering(world, [
			script(
				`for (const title of ${JSON.stringify(names)}) ` +
					`await ${TOOLS}start({ title, brief: title, model: ${JSON.stringify(model)} });`,
			),
			"One is at work, three wait.",
		]);
		await limitTo(world, tea, 1);
		await say(world, tea.session, "Do all four");
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		const order = (...left: readonly string[]) =>
			b.wait(
				`[...document.querySelectorAll("[data-coordinator-queued]")].map((row) => row.innerText.trim()).join() === ` +
					JSON.stringify(left.join()),
			);
		await order(names[1]!, names[2]!, names[3]!);
		await b.settled("[data-coordinator-queue]");
		await shot(b, "55-queue");
		await b.click(`[aria-label="Start next: Pick a font"]`);
		await order(names[3]!, names[1]!, names[2]!);
		await b.click(`[aria-label="Remove from the queue: Compare the shop prices"]`);
		await order(names[3]!, names[1]!);
	});

	it("makes one with a project from GitHub, named like it, and says what an address lacks", BROWSER, async (t) => {
		const world = await opened(DESKTOP);
		const dev = join(world.t.home, "dev");
		const folder = join(dev, "teapot");
		const repo = await testRepo(world.t.home);
		await mkdir(join(dev, "tea"), { recursive: true });
		await writeFile(join(dev, "tea", "mine.md"), "Mine\n");
		const github = join(world.t.home, "github");
		await git(repo.root, "clone", "-q", "--bare", repo.origin, join(github, "ann", "teapot.git"));
		const waitsFor = join(world.t.home, "go");
		ghAnswers({}, { waitsFor });
		const settings = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${github}/.insteadOf` };
		Object.assign(process.env, settings, { GIT_CONFIG_VALUE_0: "https://github.com/" });
		t.after(() => {
			for (const name of [...Object.keys(settings), "GIT_CONFIG_VALUE_0"]) delete process.env[name];
		});
		await startOn(world, await modelAnswering(world, ["Looked.", "Heard."]));
		const b = page.browser;
		await page.open(`/?app=${CoordinatorApp}`);
		await b.click("[data-coordinator-make-new]");
		await b.wait(shown("[data-coordinator-clone]"));
		const form = `document.querySelector("[data-coordinator-make]").textContent`;
		await b.type("[data-coordinator-clone]", "ann");
		await b.wait(`document.body.textContent.includes("like owner/repository")`);
		await b.type("[data-coordinator-clone]", "/tea");
		await b.wait(`${form}.includes("a folder named tea") && ${form}.includes("Clone into")`);
		await b.wait(`${form}.includes("~/dev")`);
		await b.settled("[data-coordinator-make]");
		await shot(b, "58-make-clone");
		await b.click("[data-things-make-go]");
		await b.wait(`document.body.textContent.includes("There is something else in ${join(dev, "tea")}.")`);
		await b.settled("[data-coordinator-make]");
		await shot(b, "59-make-clone-taken");
		await b.type("[data-coordinator-clone]", "pot");
		await b.wait(`${form}.includes("a folder named teapot")`);
		const isLocked = `document.querySelector("[data-coordinator-make]").inert`;
		assert.equal(await b.evaluate(isLocked), false);
		await b.click("[data-things-make-go]");
		// What was handed over is being cloned: nothing written now would count.
		await b.wait(isLocked);
		await writeFile(waitsFor, "");
		// A thread looks through it first, as nobody switched that off.
		await b.wait(`document.querySelector("[data-coordinator-overview]")?.textContent.includes("Suggest a setup")`);
		await b.wait(`document.querySelector("[data-coordinator-screen]").textContent.includes("teapot")`);
		const place = (await b.evaluate<string>("location.pathname")).split("/").at(-1) as WorkspaceId;
		assert.equal(await folderIt(world, (await teaAt(world, place)).session), folder);
	});

	const map = process.env.MAP_PLUGIN;
	const withMap = { ...BROWSER, skip: BROWSER.skip || (map === undefined ? "no MAP_PLUGIN" : false) };
	it("sets a coordinator up on the Map where that is installed, Back returning to the chat", withMap, async () => {
		const copy = await pluginCopy(map);
		try {
			const world = await opened(DESKTOP, "light", [copy]);
			const tea = await coordinatorAnswering(world, ["Hi."]);
			const b = page.browser;
			await page.open(`/at/w/${tea.place}`);
			await b.wait(shown("[data-coordinator-screen] [data-composer]"));
			await b.click("[data-coordinator-set-up]");
			await b.wait(`location.search.includes("badlogic.map.app") && document.body.textContent.includes("Tea")`);
			await b.wait(`document.querySelector("[data-coordinator-screen]") === null`);
			await b.evaluate("new Promise((done) => setTimeout(done, 1500))");
			await shot(b, "41-map");
			assert.match(await b.evaluate<string>("location.pathname"), new RegExp(tea.place));
			await b.back();
			await b.wait(shown("[data-coordinator-screen] [data-composer]"));
		} finally {
			await rm(copy, { recursive: true, force: true });
		}
	});

	it("shows a coordinator that stands in another one its own chat and goal", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const outer = await coordinatorAnswering(world, ["Hi."], { goal: "The outer goal" });
		const inner = await coordinatorAnswering(world, ["Hi."], { in: outer.place, goal: "The inner goal" });
		assert.notEqual(inner.coordinator, outer.coordinator);
		const b = page.browser;
		await page.open(`/at/w/${inner.place}`);
		await b.wait(shown(`[data-coordinator-screen] [data-transcript-session="${inner.session}"]`));
		const text = await b.text("[data-coordinator-screen]");
		assert.match(text, /The inner goal/);
		assert.doesNotMatch(text, /The outer goal/);
	});

	it("lets a message to another project go once someone read it whole", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const { place } = await coordinatorAnswering(world, ["Heard.", "Heard."]);
		const shop = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Shop");
		await teaAt(world, shop);
		const message =
			"What does green tea cost this week?\n\nWe need a price for 200 bags, and when you could send them.";
		const tea = await teaAt(world, place);
		const write = (project: string, text = message) =>
			coordinatingAs(world, tea, (ref, ctx) => ref.write({ project, message: text }, ctx));
		await write("shop");
		await write("The office", "We are out of cups.");
		// Two of one name, told apart by where they are.
		const inner = await makePlace(world, shop, CoordinatedWorkspace.name, "Office");
		await teaAt(world, inner);
		const outer = await makePlace(world, world.pi, CoordinatedWorkspace.name, "Office");
		await teaAt(world, outer);
		// And two that stand in the same place.
		await teaAt(world, await makePlace(world, world.pi, CoordinatedWorkspace.name, "office"));
		const b = page.browser;
		await page.open(`/at/w/${place}`);
		const left = (count: number) =>
			b.wait(`document.querySelectorAll("[data-coordinator-letter]").length === ${count}`);
		await left(2);
		await b.settled("[data-coordinator-letters]");
		await shot(b, "100-letters");
		await b.click("[data-coordinator-letter=shop] [data-coordinator-letter-open]");
		await b.settled("[data-coordinator-letter-text]");
		// Found by its name.
		await b.wait(`document.querySelector("[data-coordinator-letter-to]").textContent.includes("Shop")`);
		await shot(b, "101-letter");
		await b.click("[data-coordinator-letter-always]");
		await b.wait(`document.querySelector("[data-coordinator-letter-text]") === null`);
		await left(1);
		await b.click("[data-coordinator-letter='The office'] [data-coordinator-letter-open]");
		await b.settled("[data-coordinator-letter-text]");
		// Nobody picked for people.
		await b.wait(`document.querySelector("[data-coordinator-letter-once]").disabled`);
		await shot(b, "102-letter-unknown");
		// The sheet of the last thing there is stays while its letter is on its way.
		const change = (act: "goes" | "waits") =>
			world.t.host.root(async (ctx) => {
				const store = await ctx.get(LetterStore, {});
				const { items } = await store.letters.waiting.page({ coordinator: tea.coordinator }, 1, ctx);
				office ??= items[0]!.id;
				await (act === "goes" ? store.goes({ id: office, to: "far" }, ctx) : store.waits({ id: office }, ctx));
			}, context);
		let office: string | undefined;
		await change("goes");
		await b.wait(`document.querySelector("[data-coordinator-no-threads]") !== null`);
		await b.wait(`document.querySelector("[data-coordinator-letter-text]") !== null`);
		await change("waits");
		await left(1);
		await b.wait(`document.querySelector("[data-coordinator-letter-tried]") !== null`);
		await shot(b, "105-letter-tried");
		await b.click("[data-coordinator-letter-to] button");
		await b.wait(`document.querySelector('[data-pick-option="${inner}"]').textContent === "Office (Shop)"`);
		await b.wait(
			`document.querySelector('[data-pick-option="${outer}"]').textContent === "Office (${outer.slice(-6)})"`,
		);
		await shot(b, "104-letter-places");
		await b.click(`[data-pick-option="${inner}"]`);
		await b.wait(`!document.querySelector("[data-coordinator-letter-once]").disabled`);
		await b.click("[data-coordinator-letter-deny]");
		await left(0);
		await b.click("[data-coordinator-goal-link]");
		await b.click("[data-coordinator-link=Shop]");
		await b.settled("[data-coordinator-link-drop]");
		await shot(b, "103-link");
		await b.click("[data-coordinator-link-drop]");
		await b.wait(`document.querySelector("[data-coordinator-link]") === null`);
	});

	it("has a thread propose a setup, accepted part by part", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const proposal: Proposal = {
			command: "npm ci && npm run build",
			instructions: "Run `npm test` before every commit.\n\nKeep the README short.",
			schedules: [
				{
					title: "Check the dependencies",
					brief: "List what is out of date, and what each update would change.",
					when: { every: "week", on: [1, 2, 3, 4, 5], at: "09:00" },
					zone: "Europe/Berlin",
					readOnly: true,
				},
			],
			tasks: [{ title: "Fix the flaky test", brief: "Find why the cups test fails now and then" }],
		};
		const tea = await coordinatorAnswering(world, [
			script(`return await ${TOOLS}propose(${JSON.stringify(proposal)});`),
			"A shop for tea, built with npm.",
			"Heard.",
		]);
		const b = page.browser;
		// Its settings ask for it, once.
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.click("[data-coordinator-explores]");
		await b.wait(`document.querySelector("[data-coordinator-settings]").textContent.includes("above the threads")`);
		await page.open(`/at/w/${tea.place}`);
		const left = (count: number) =>
			b.wait(`document.querySelectorAll("[data-coordinator-advised]").length === ${count}`);
		await left(4);
		await b.settled("[data-coordinator-advice]");
		await shot(b, "96-advice");
		const accept = async (kind: Advice["kind"], name: string) => {
			await b.click(`[data-coordinator-advised="${kind}"] [data-coordinator-advice-open]`);
			await b.settled("[data-coordinator-advice-text]");
			await shot(b, name);
			await b.click("[data-coordinator-advice-accept]");
			await b.wait(`document.querySelector("[data-coordinator-advice-text]") === null`);
		};
		await accept("command", "97-advice-command");
		await left(3);
		await accept("instructions", "98-advice-instructions");
		await left(2);
		await accept("schedule", "99-advice-schedule");
		await left(1);
		await accept("task", "99-advice-task");
		await left(0);
		await b.wait(`document.querySelector("[data-coordinator-overview]")?.textContent.includes("Fix the flaky test")`);
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.wait(`document.querySelector("[data-coordinator-work=setup]")?.value === "npm ci && npm run build"`);
		await b.wait(`document.querySelector("[data-coordinator-instructions]")?.textContent.includes("npm test")`);
		await b.wait(
			`document.querySelector("[data-coordinator-settings]").textContent.includes("Check the dependencies")`,
		);
	});

	it("shows when a thread goes on after its model's usage limit", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const green = await newSession(world, tea.place, "Green tea");
		const text = "model_error: You have hit your ChatGPT usage limit (plus plan). Try again in ~4320 min.";
		const run = { run: 9, outcome: "failed" as const, text, said: [], asks: [], work: false, news: true };
		await reportingAs(world, tea, green, (ref, ctx) =>
			ref.ended({ ...run, endedAt: epochNow(), before: NO_TIME }, ctx),
		);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		const row = `[data-coordinator-thread-row="${green}"]`;
		await b.wait(shown(`${row} [data-coordinator-goes-on]`));
		const words = await b.evaluate(`document.querySelector('${row} [data-coordinator-goes-on]').textContent`);
		assert.match(String(words), /^Goes on \w+, .*\d\d:\d\d$/);
		// The coordinator's own, above all.
		await reportingAs(world, tea, tea.session, (ref, ctx) =>
			ref.ended({ ...run, endedAt: epochNow(), before: NO_TIME }, ctx),
		);
		await b.wait(shown("[data-coordinator-own-goes-on]"));
		await b.settled("[data-coordinator-overview]");
		await shot(b, "99-usage-limit");
	});

	it("shows what the workspace spent, by thread", BROWSER, async () => {
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, ["Hi."]);
		const [green, black] = [
			await newSession(world, tea.place, "Green tea"),
			await newSession(world, tea.place, "Black tea"),
		];
		const spend = (session: typeof green, cost: number, input: number) =>
			reportingAs(world, tea, session, (ref, ctx) => ref.spent({ cost, input, output: 4_200 }, ctx));
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.click(`[data-coordinator-tab="context"]`);
		await b.wait(shown("[data-coordinator-files]"));
		assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-usage]") === null`), true);
		await spend(green, 1_250_000, 1_300_000);
		await spend(black, 3_400_000, 5_000_000);
		await spend(tea.session, 4_000, 900);
		await b.wait(`document.querySelector("[data-coordinator-usage]")?.textContent.includes("4.65")`);
		await b.settled("[data-coordinator-context]");
		await shot(b, "97-usage");
		await b.click("[data-coordinator-usage] button");
		await b.wait(shown("[data-coordinator-usage-table]"));
		const rows = await b.evaluate(
			`[...document.querySelectorAll("[data-coordinator-usage-table] tbody tr")].map((row) => [...row.children].map((cell) => cell.textContent).join("|"))`,
		);
		assert.deepEqual(rows, [
			"Black tea|5M|4.2K|$3.40",
			"Green tea|1.3M|4.2K|$1.25",
			"Coordinator|900|4.2K|<$0.01",
			"Total|6.3M|12.6K|$4.65",
		]);
		await b.settled("[data-coordinator-usage-table]");
		await shot(b, "98-usage-table");
	});

	it("adds files and folders to the workspace, opens them beside the chat and drops them", BROWSER, async () => {
		const folder = await mkdtemp(join(await realpath(tmpdir()), "coordinator-added-"));
		await writeFile(join(folder, "spec.md"), "# The spec\n\nTwo cups, one pot.");
		await mkdir(join(folder, "api"));
		await writeFile(join(folder, "api", "cups.json"), `{ "cups": 2 }`);
		const world = await opened(DESKTOP);
		const tea = await coordinatorAnswering(world, ["Hi."], { folder });
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.click(`[data-coordinator-tab="context"]`);
		await b.click("[data-coordinator-file-add]");
		await b.wait(shown("[data-coordinator-file-adds]"));
		await b.settled("[data-coordinator-file-adds]");
		await shot(b, "91-file-add");
		await b.click(`[data-coordinator-file-adds="file"]`);
		await b.click(`[data-files-entry="spec.md"]`);
		await b.wait(shown(`[data-coordinator-file="spec.md"]`));

		await b.click("[data-coordinator-file-add]");
		await b.click(`[data-coordinator-file-adds="folder"]`);
		await b.click(`[data-files-entry="api"]`);
		await b.wait(`document.querySelector("[data-files-picker-at]")?.dataset.filesPickerAt.endsWith("api")`);
		await b.click("[data-files-use]");
		await b.wait(shown(`[data-coordinator-file="api"]`));

		// One from the device the page is open on lands on the machine.
		await b.click("[data-coordinator-file-add]");
		await b.wait(shown("[data-coordinator-file-adds]"));
		await b.evaluate(
			`(() => { const at = document.querySelector("[data-coordinator-file-upload]"); at.click = () => {}; document.querySelector("[data-coordinator-file-adds=upload] button, button[data-coordinator-file-adds=upload]").click(); const picked = new DataTransfer(); picked.items.add(new File(["Blue ones."], "Our cups.txt")); picked.items.add(new File(["?"], "no\\\\name")); at.files = picked.files; at.dispatchEvent(new Event("change", { bubbles: true })); })()`,
		);
		// One that can't go there is named, and keeps none of the others.
		await b.wait(`document.body.textContent.includes("no\\\\name:")`);
		await shot(b, "95-file-failed");
		await b.back();
		await b.wait(shown(`[data-coordinator-file="Our cups.txt"]`));
		await b.settled("[data-coordinator-context]");
		await shot(b, "92-files");

		await b.click(`[data-coordinator-file="Our cups.txt"] a`);
		await b.wait(`document.querySelector("[data-coordinator-opened-file]")?.textContent.includes("Blue ones.")`);
		await b.back();
		await b.click(`[data-coordinator-file="spec.md"] a`);
		await b.wait(`document.querySelector("[data-coordinator-opened-file]")?.textContent.includes("one pot")`);
		await b.settled("[data-coordinator-opened-file]");
		await shot(b, "93-file-open");
		await b.click("[data-coordinator-back]");
		// A folder is looked through there, and a file in it opens there, too.
		await b.click(`[data-coordinator-file="api"] a`);
		await b.click(`[data-coordinator-opened-file] [data-files-entry="cups.json"]`);
		await b.wait(`document.querySelector("[data-coordinator-opened-file=file]")?.textContent.includes('"cups"')`);
		// The folder stays as it was meanwhile, with what is being sent there.
		await b.evaluate(`document.querySelector("[data-coordinator-opened-file=folder]").dataset.same = ""`);
		await b.back();
		await b.wait(shown("[data-coordinator-opened-file=folder][data-same]"));
		await b.wait(shown(`[data-coordinator-opened-file] [data-files-entry="cups.json"]`));
		await b.click("[data-coordinator-back]");

		await b.click(`[data-coordinator-file="spec.md"] button`);
		await b.type("[data-coordinator-file-about]", "What to build");
		await b.settled("[data-coordinator-file-about]");
		await shot(b, "94-file-about");
		await b.click("[data-coordinator-file-save]");
		await b.wait(
			`document.querySelector("[data-coordinator-file='spec.md']")?.textContent.includes("What to build")`,
		);
		await b.click(`[data-coordinator-file="api"] button`);
		await b.click("[data-coordinator-file-drop]");
		await b.wait(`document.querySelector("[data-coordinator-file='api']") === null`);
		assert.deepEqual(await readdir(join(folder, "api")), ["cups.json"]);
		// Where the threads' folder is gone, one still gets to all others.
		await rm(folder, { recursive: true, force: true });
		await b.click("[data-coordinator-file-add]");
		await b.click(`[data-coordinator-file-adds="folder"]`);
		await b.wait(shown("[data-files-use]"));
	});

	it("lists the repositories threads may work in, and how they work in each", BROWSER, async () => {
		const world = await opened(PHONE);
		const [own, store] = [await testRepo(world.t.home), await testRepo(world.t.home, "store")];
		const tea = await coordinatorAnswering(world, ["Hi."], { folder: own.root });
		const machine = await thisMachine(world);
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			// Cast: a full path.
			withTicks(ref, "configure")!.addRepository({ folder: { machine, folder: store.root as FolderPath } }, ctx),
		);
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.click("[data-coordinator-goal-link]");
		await b.wait(shown(`[data-coordinator-repository="store"]`));
		await b.click("[data-coordinator-repository-add]");
		await b.type("[data-coordinator-repository-clone]", "not a project at all");
		await b.click("[data-coordinator-repository-save]");
		await b.wait(`document.querySelector("[role=alert]")?.textContent.includes("owner/repository")`);
		await shot(b, "95-repository-add");
		await b.back();
		await b.click(`[data-coordinator-repository="store"]`);
		await b.type("[data-coordinator-repository-base]", "develop");
		await b.type("[data-coordinator-repository-setup]", "npm ci");
		await b.settled("[data-coordinator-repository-setup]");
		await shot(b, "96-repository");
		await b.click("[data-coordinator-repository-save]");
		await b.wait(`document.querySelector('[data-coordinator-repository="store"]')?.textContent.includes("develop")`);
		await b.click(`[data-coordinator-repository="store"]`);
		assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-repository-setup]").value`), "npm ci");
		await b.click("[data-coordinator-repository-drop]");
		await b.wait(`document.querySelector('[data-coordinator-repository="store"]') === null`);
	});

	it("shows a Viewer how things stand, and nothing they can't do", BROWSER, async () => {
		let at: { readonly tea: Tea; readonly black: SessionId } | undefined;
		page = await openPage(
			{
				plugins: [plugin, TEST_MODEL_PROVIDER],
				as: async (server) => {
					const tea = await busy(await worldOf(server));
					at = { tea, black: tea.black };
					return person(server, { name: "Vic", in: [tea.place], role: "viewer" }, context);
				},
				viewport: DESKTOP,
			},
			context,
		);
		const { tea, black } = at!;
		const b = page.browser;
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown(`[data-coordinator-thread-row="${black}"] [data-coordinator-state="waitsForAnswer"]`));
		await b.wait(shown(`[data-transcript-session="${tea.session}"]`));
		await shot(b, "32-viewer");
		for (const act of ["new", "row-resolve", "request", "waiting", "goal-link"])
			assert.equal(await b.evaluate(`document.querySelector("[data-coordinator-${act}]") === null`), true, act);
	});

	it("gives a guest of one thread that thread alone, whatever address they come by", BROWSER, async () => {
		let at: { readonly tea: Tea; readonly thread: SessionId } | undefined;
		page = await openPage(
			{
				plugins: [plugin, TEST_MODEL_PROVIDER],
				// Everything is there before the page signs in as the guest.
				as: async (server) => {
					const world = await worldOf(server);
					const tea = await coordinatorAnswering(world, ["Hi."], { goal: "A secret goal" });
					const model = await modelAnswering(world, ["Hello."]);
					const thread = await newSession(world, tea.place, "Green tea", { model });
					await newSession(world, tea.place, "Black tea");
					at = { tea, thread };
					return person(server, { name: "Leo", in: [thread], role: "participant" }, context);
				},
				viewport: DESKTOP,
			},
			context,
		);
		const { tea, thread } = at!;
		const b = page.browser;
		await page.open(`/at/w/${thread}`);
		await b.wait(shown(`[data-coordinator-guest="${thread}"] [data-composer]`));
		await b.settled("[data-coordinator-guest]");
		await shot(b, "31-guest");
		const text = await b.text("body");
		assert.doesNotMatch(text, /Black tea|secret goal/);
		// The rest of the workspace is Roam's to refuse.
		await page.open(`/at/w/${tea.place}`);
		await b.wait(shown("[data-things-not-available]"));
	});
});

/** Takes out what was typed in the field `selector` matches. */
const emptied = (b: Browser, selector: string) =>
	b.evaluate(
		`(() => { const at = document.querySelector('${selector}'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(at, ""); at.dispatchEvent(new Event("input", { bubbles: true })); })()`,
	);

/** Saves the page as `<name>.png` in `COORDINATOR_SHOTS`, where that is given. */
async function shot(b: Browser, name: string): Promise<void> {
	if (SHOTS === undefined) return;
	await mkdir(SHOTS, { recursive: true });
	// At twice its pixels, so an image stays sharp on a high-density screen.
	const clip = await b.evaluate<object>("({ x: 0, y: 0, width: innerWidth, height: innerHeight, scale: 2 })");
	const { data } = (await b.call("Page.captureScreenshot", { format: "png", clip })) as { readonly data: string };
	await writeFile(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}
