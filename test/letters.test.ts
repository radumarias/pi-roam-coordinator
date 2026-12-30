// What a project's coordinator writes to another's, on a real server with faux models: it waits until a person who may
// write there lets it go, brings one answer back, and agents have no way around that.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type PersonId,
	type SessionId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type PagePerson, person, TEST_MODEL_PROVIDER, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import {
	CoordinatedWorkspace,
	type CoordinatorId,
	CoordinatorKind,
	LETTERS_MAX,
	type Letter,
	type Link,
} from "../contract.ts";
import { LetterStore } from "../letter-store.ts";
import {
	as,
	coordinating,
	coordinatingAs,
	coordinatorAnswering,
	makePlace,
	modelAnswering,
	newSession,
	noticesFor,
	pluginCopy,
	reportingAs,
	saidIn,
	say,
	script,
	setPrivate,
	startOn,
	type Tea,
	TOOLS,
	teaAt,
	toldIn,
	type World,
	worldOf,
} from "./world.ts";

let world: World;
let plugin: string;

beforeEach(async () => {
	plugin = await pluginCopy();
	world = await worldOf(await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context));
});

afterEach(async () => {
	const { errors } = world.t;
	await world.t.close(context);
	await rm(plugin, { recursive: true, force: true });
	assert.deepEqual(errors, []);
});

const HEARD = Array.from({ length: 8 }, () => "Heard.");

/** Another project named `name`, whose coordinator answers `answers`. */
async function project(name: string, answers: readonly string[] = HEARD): Promise<Tea> {
	await startOn(world, await modelAnswering(world, answers));
	return teaAt(world, await makePlace(world, world.pi, CoordinatedWorkspace.name, name));
}

/** What `tea` waits to send as `who` sees it, once there are `count`. */
const lettersOf = (tea: Tea, count: number, who = world.owner): Promise<readonly Letter[]> =>
	coordinating(world, who, tea, (ref, ctx) =>
		until(withTicks(ref, "read")!.letters, ({ length }) => length === count, within(`${count} letters`, ctx)),
	);

/** To whom `tea` may always write, once there are `count`. */
const linksOf = (tea: Tea, count: number): Promise<readonly Link[]> =>
	coordinating(world, world.owner, tea, (ref, ctx) =>
		until(withTicks(ref, "read")!.links, ({ length }) => length === count, within(`${count} links`, ctx)),
	);

type To = "once" | "always" | "deny";

const decide = (tea: Tea, { id }: Letter, to: To, place?: WorkspaceId, who: PagePerson = world.owner, name?: string) =>
	coordinating(world, who, tea, (ref, ctx) =>
		withTicks(ref, "configure")!.decideLetter(
			{ id, to, ...(place === undefined ? {} : { place }), ...(name === undefined ? {} : { name }) },
			ctx,
		),
	);

const write = (tea: Tea, letter: { project?: string; answers?: string; message: string }) =>
	coordinatingAs(world, tea, (ref, ctx) => ref.write(letter, ctx));

/** The id of the letter that holds `text`, as the coordinator of `tea` read it. */
async function heardIn(tea: Tea, text: string): Promise<string> {
	const said = await saidIn(world, tea.session, (all) => all.includes(text), `"${text}" to arrive`);
	const from = said.slice(said.indexOf(text));
	return /answers: \\*"([^"\\]+)\\*"/.exec(from)![1]!;
}

/** Gives `who` a role in the project `tea`. */
const roleAt = (tea: Tea, { person: id }: PagePerson, role: "viewer" | "participant") =>
	as(world, world.owner, async (ctx) => {
		const shares = withTicks(await ctx.get(Workspace, { workspace: tea.place }), "share")!;
		await shares.setRole({ party: { kind: "person", person: id }, role }, ctx);
	});

/** Whether `text` was said to `session`. */
const isIn = async (session: SessionId, text: string) =>
	(await saidIn(world, session, () => true, "what was said")).includes(text);

describe("what a coordinator writes to another project", () => {
	it("waits until a person lets it go, and brings one answer back", async () => {
		const shop = await project("Shop");
		const asks = script(`return await ${TOOLS}write({ project: "shop", message: "What does green tea cost?" });`);
		const tea = await coordinatorAnswering(world, [asks, "It waits.", ...HEARD]);
		await say(world, tea.session, "Ask the shop what green tea costs.");
		const [letter] = await lettersOf(tea, 1);
		assert.deepEqual([letter!.project, letter!.text], ["shop", "What does green tea cost?"]);
		assert.match(await saidIn(world, tea.session, (all) => all.includes("It waits."), "its turn"), /waits/);
		assert.match(await toldIn(world, tea.session), /__write\b/);
		await noticesFor(world, world.owner, tea, (all) => all.some(({ event }) => event === "asks"), "the notice");
		const { letters } = await coordinatingAs(world, tea, (ref, ctx) => ref.look({}, ctx));
		assert.equal(letters?.length, 1);
		assert.equal(await isIn(shop.session, "green tea"), false);

		await decide(tea, letter!, "once", shop.place);
		await lettersOf(tea, 0);
		await assert.rejects(decide(tea, letter!, "once", shop.place), /already/);
		const id = await heardIn(shop, "What does green tea cost?");
		assert.match(await saidIn(world, shop.session, () => true, "it"), /another project, "Tea"/);

		// Nobody else's to answer, nor by one it didn't go to.
		await assert.rejects(write(tea, { answers: id, message: "Me!" }), /answered/);
		assert.deepEqual(await write(shop, { answers: id, message: "Four a bag." }), { as: "sent" });
		await saidIn(world, tea.session, (all) => all.includes("Four a bag."), "the answer");
		await assert.rejects(write(shop, { answers: id, message: "Or five." }), /answered/);
		// It was let go once.
		assert.deepEqual(await write(tea, { project: "Shop", message: "And black?" }), { as: "waits" });
		assert.deepEqual(await linksOf(tea, 0), []);
	});

	it("goes by itself where people always allow it, until they take that back", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		await write(tea, { project: "The shop", message: "One" });
		await decide(tea, (await lettersOf(tea, 1))[0]!, "always", shop.place);
		const [link] = await linksOf(tea, 1);
		assert.equal(link!.name, "Shop");
		await heardIn(shop, "One");
		await say(world, tea.session, "Whom may you write to?");
		assert.match(await toldIn(world, tea.session, "workspace_projects"), /^- Shop$/m);
		assert.deepEqual(await write(tea, { project: " SHOP ", message: "Two" }), { as: "sent" });
		await heardIn(shop, "Two");
		// One way only.
		assert.deepEqual(await write(shop, { project: "Tea", message: "Hello" }), { as: "waits" });
		await coordinating(world, world.owner, tea, (ref, ctx) =>
			withTicks(ref, "configure")!.dropLink({ to: link!.to }, ctx),
		);
		assert.deepEqual(await write(tea, { project: "Shop", message: "Three" }), { as: "waits" });
	});

	it("waits again once the name people allowed is another's, or two projects'", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		const call = (tea: Tea, name: string) =>
			as(world, world.owner, async (ctx) => {
				await withTicks(await ctx.get(Workspace, { workspace: tea.place }), "rename")!.setName({ name }, ctx);
			});
		await write(tea, { project: "Shop", message: "One" });
		const [first] = await lettersOf(tea, 1);
		// Called so where they decided, not any more.
		await assert.rejects(decide(tea, first!, "always", shop.place, world.owner, "Shed"), /another name/);
		await decide(tea, first!, "always", shop.place, world.owner, "Shop");
		// Another one of that name: which was meant is for people to say.
		const other = await project("shop");
		assert.deepEqual(await write(tea, { project: "Shop", message: "To whom?" }), { as: "waits" });
		await call(other, "Office");
		assert.deepEqual(await write(tea, { project: "Shop", message: "Two" }), { as: "sent" });
		// Whoever may rename the one they allowed doesn't get what is meant for another.
		await call(shop, "Finance");
		assert.deepEqual(await write(tea, { project: "Finance", message: "Our numbers" }), { as: "waits" });
		await linksOf(tea, 1);
		assert.deepEqual(await write(tea, { project: "Shop", message: "No more" }), { as: "waits" });
		await linksOf(tea, 0);
		assert.equal(await isIn(shop.session, "Our numbers"), false);
	});

	it("waits again once who allowed it may no more decide here", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		const editor = await person(world.t, { name: "Ed", in: [tea.place, shop.place], role: "editor" }, context);
		await write(tea, { project: "Shop", message: "One" });
		await decide(tea, (await lettersOf(tea, 1))[0]!, "always", shop.place, editor);
		await roleAt(tea, editor, "participant");
		assert.deepEqual(await write(tea, { project: "Shop", message: "Two" }), { as: "waits" });
		await linksOf(tea, 0);
	});

	it("arrives, though the server stopped while it was on its way", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		await write(tea, { project: "Shop", message: "Cut off" });
		await write(tea, { project: "Nowhere", message: "Lost" });
		const bar = await project("Bar");
		await write(tea, { project: "Bar", message: "Maybe there" });
		const [one, two, three] = await lettersOf(tea, 3);
		const asksOf = (count: number) =>
			noticesFor(world, world.owner, tea, ({ length }) => length === count, `${count} notices`);
		await asksOf(3);
		await setPrivate(world, bar.session, true);
		await world.t.host.root(async (ctx) => {
			const store = await ctx.get(LetterStore, {});
			await store.goes({ id: one!.id, to: shop.coordinator }, ctx);
			await store.goes({ id: two!.id, to: "gone" }, ctx);
			await store.goes({ id: three!.id, to: bar.coordinator }, ctx);
			// By itself, but people took that back before it went.
			const own = { id: uuidv7(), coordinator: tea.coordinator, project: "Shop", text: "No more" };
			await store.put({ ...own, to: shop.coordinator }, ctx);
			await store.replies({ id: three!.id, text: "It was." }, ctx);
		}, context);
		world = { ...world, t: await world.t.restart(context) };
		const id = await heardIn(shop, "Cut off");
		// What can't arrive waits for people again, who are told.
		const [untried, ...tried] = (await lettersOf(tea, 3)).toSorted(
			(a, b) => Number(a.isMaybeThere) - Number(b.isMaybeThere),
		);
		assert.deepEqual([untried!.text, untried!.isMaybeThere], ["No more", false]);
		assert.deepEqual(
			tried,
			[two, three].map((one) => ({ ...one, isMaybeThere: true })),
		);
		assert.equal(await isIn(shop.session, "No more"), false);
		await asksOf(6);
		await decide(tea, untried!, "deny");
		// It may have before: then it is answered all the same, with what may be there of that.
		await assert.rejects(write(bar, { answers: three!.id, message: "It wasn't." }), /other words/);
		assert.deepEqual(await write(bar, { answers: three!.id, message: "It was." }), { as: "sent" });
		await saidIn(world, tea.session, (all) => all.includes("It was."), "the answer");
		// Nor does it go to another, too, as both would answer.
		await assert.rejects(decide(tea, two!, "once", shop.place), /may have arrived/);
		await decide(tea, two!, "deny");
		await saidIn(world, tea.session, (all) => all.includes("may have arrived"), "that nobody knows");
		await lettersOf(tea, 0);
		assert.deepEqual(await write(shop, { answers: id, message: "Whole." }), { as: "sent" });
		assert.match(
			await saidIn(world, tea.session, (all) => all.includes("Whole."), "it"),
			/what you wrote there \(.{1,3}Cut off/,
		);
	});

	it("waits where the project people allowed is gone", async () => {
		const tea = await coordinatorAnswering(world, HEARD);
		// Casts: ids no one has.
		const link = { to: "gone" as CoordinatorId, name: "Ghost", by: "nobody" as PersonId };
		await world.t.host.root(
			async (ctx) =>
				(await ctx.get(LetterStore, {})).link({ coordinator: tea.coordinator as CoordinatorId, ...link }, ctx),
			context,
		);
		assert.deepEqual(await write(tea, { project: "Ghost", message: "Boo" }), { as: "waits" });
		await linksOf(tea, 0);
	});

	it("waits again once who allowed it may no more write there", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		const editor = await person(world.t, { name: "Ed", in: [tea.place], role: "editor" }, context);
		await write(tea, { project: "Shop", message: "One" });
		const [letter] = await lettersOf(tea, 1);
		await assert.rejects(decide(tea, letter!, "always", shop.place, editor), /write there/);
		await roleAt(shop, editor, "participant");
		await decide(tea, letter!, "always", shop.place, editor);
		await linksOf(tea, 1);
		assert.deepEqual(await write(tea, { project: "Shop", message: "Two" }), { as: "sent" });
		await roleAt(shop, editor, "viewer");
		assert.deepEqual(await write(tea, { project: "Shop", message: "Three" }), { as: "waits" });
		await linksOf(tea, 0);
	});

	it("is turned down, which its coordinator hears", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		await write(tea, { project: "Shop", message: "Our secret" });
		await decide(tea, (await lettersOf(tea, 1))[0]!, "deny");
		await saidIn(world, tea.session, (all) => all.includes("turned down"), "that it was turned down");
		assert.equal(await isIn(shop.session, "Our secret"), false);
	});

	it("is an Editor's to let go, and nobody's who has one thread only", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		await write(tea, { project: "Shop", message: "One" });
		const [letter] = await lettersOf(tea, 1);
		const helper = await person(world.t, { name: "Pa", in: [tea.place, shop.place], role: "participant" }, context);
		await coordinating(world, helper, tea, async (ref) => assert.equal(withTicks(ref, "configure"), undefined));
		assert.equal((await lettersOf(tea, 1, helper)).length, 1);
		const model = await modelAnswering(world, ["Done."]);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Do One", model }, ctx),
		);
		const guest = await person(world.t, { name: "Gu", in: [thread!], role: "editor" }, context);
		await coordinating(world, guest, { ...tea, place: thread! }, async (ref, ctx) => {
			assert.deepEqual(await until(withTicks(ref, "read")!.letters, () => true, ctx), []);
			assert.deepEqual(await until(withTicks(ref, "read")!.links, () => true, ctx), []);
			assert.equal(withTicks(ref, "configure"), undefined);
		});
		// Nor an agent's, whatever its role.
		await assert.rejects(
			coordinatingAs(world, tea, async (_ref, ctx) => {
				const held = await ctx.get(CoordinatorKind.contract, { workspace: tea.session, thing: tea.coordinator });
				const configure = withTicks(held, "configure");
				if (configure === undefined) throw new Error("not given");
				await configure.decideLetter({ id: letter!.id, to: "deny" }, ctx);
			}),
			/not given|person/,
		);
	});

	it("is refused where nobody could see or send it", async () => {
		const shop = await project("Shop");
		const tea = await coordinatorAnswering(world, HEARD);
		await assert.rejects(write(tea, { message: "To whom?" }), /project/);
		await assert.rejects(write(tea, { project: "Shop", answers: "x", message: "Both" }), /project/);
		await assert.rejects(write(tea, { project: "Shop", message: "Seen\u200b\u200bnot" }), /see/);
		await write(tea, { project: "Shop", message: "One" });
		const [letter] = await lettersOf(tea, 1);
		await assert.rejects(decide(tea, letter!, "once"), /which project/);
		await assert.rejects(decide(tea, letter!, "once", tea.place), /another/);
		await assert.rejects(decide(tea, letter!, "once", shop.session), /write there/);
		await setPrivate(world, shop.session, true);
		await assert.rejects(decide(tea, letter!, "once", shop.place), /Private|hears/);
		await setPrivate(world, shop.session, false);
		assert.equal((await lettersOf(tea, 1)).length, 1);
		for (let n = 1; n < LETTERS_MAX; n++) await write(tea, { project: "Shop", message: `${n}` });
		await assert.rejects(write(tea, { project: "Shop", message: "One more" }), /at most/);
		await decide(tea, letter!, "once", shop.place);
		await heardIn(shop, "One");
	});
});

describe("Roam's own messages between agents", () => {
	it("reach the project's own sessions, and no other project's", async () => {
		const shop = await project("Shop");
		const send = (session: string, message: string) =>
			script(
				`return await tools.pi__agent_to_agent__messages__send({ session: ${JSON.stringify(session)}, message: ${JSON.stringify(message)} });`,
			);
		const answers = script(
			`return await tools.pi__agent_to_agent__messages__answer({ session: ${JSON.stringify(shop.session)} });`,
		);
		const goes = send(shop.session, "Past people");
		const model = await modelAnswering(world, [goes, "Thread is done.", ...HEARD]);
		const tea = await coordinatorAnswering(world, [goes, answers, "Refused twice.", ...HEARD]);
		await say(world, tea.session, "Write to the shop.");
		const said = await saidIn(world, tea.session, (all) => all.includes("Refused twice."), "its turn");
		assert.equal(said.match(/belongs to another project/g)?.length, 2);
		const { thread } = await coordinatingAs(world, tea, (ref, ctx) =>
			ref.start({ title: "One", brief: "Write to the shop", model }, ctx),
		);
		const told = await saidIn(world, thread!, (all) => all.includes("Thread is done."), "the thread");
		assert.match(told, /belongs to another project/);
		assert.equal(await isIn(shop.session, "Past people"), false);

		// Its own thread is no other's, nor is a session in no project.
		const loose = await newSession(world, world.pi, "Loose");
		const isElsewhere = (session: SessionId) =>
			reportingAs(world, tea, tea.session, (ref, ctx) => ref.isElsewhere({ session }, ctx));
		assert.deepEqual(await Promise.all([thread!, loose, shop.session].map(isElsewhere)), [false, false, true]);
		// Nor is one where the coordinator above is switched off.
		const off = await makePlace(world, shop.place, Project.name, "Shed", { folder: world.t.home });
		const there = await newSession(world, off, "Quiet");
		assert.equal(await isElsewhere(there), true);
		await as(world, world.owner, async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: off }), "hide")!;
			await place.hideThing({ thing: shop.coordinator, shown: false }, ctx);
		});
		assert.equal(await isElsewhere(there), false);

		// Nor do sessions deeper within the project get past people, or lose each other.
		const deeper = await makePlace(world, tea.place, Project.name, "Kitchen", { folder: world.t.home });
		const cook = await newSession(world, deeper, "Cook", {
			model: await modelAnswering(world, [goes, "Cook is done."]),
		});
		await say(world, cook, "Write to the shop.");
		const cooked = await saidIn(world, cook, (all) => all.includes("Cook is done."), "the cook");
		assert.match(cooked, /belongs to another project/);
		assert.equal(await isIn(shop.session, "Past people"), false);
	});
});
