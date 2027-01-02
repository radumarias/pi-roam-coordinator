// What the plugin's tests on a real server share: a copy of the plugin a test server loads, a coordinated workspace whose
// coordinator and threads answer scripts on faux models, and its Coordinator, sessions and transcripts read as someone.

import { cp, mkdir, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	agentKind,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	idOf,
	type KindName,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RequestInbox,
	type RequestView,
	RolePlaces,
	type SessionId,
	sessionOf,
	sleep,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, OneThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	type LocationChoiceInput,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import {
	type AlertsShown,
	type CloneInput,
	CoordinatedWorkspace,
	type CoordinatorId,
	CoordinatorKind,
	type Notice,
	type QueuedWork,
	type ThreadFolder,
	type ThreadNote,
} from "../contract.ts";
import { LimitStore } from "../limit-store.ts";
import { coordinatorPlugin } from "../plugin.ts";
import { sweep } from "../reports.ts";
import { Turns } from "../turns.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The tools' names in a script, up to their verb. */
export const TOOLS = `tools.${agentKind(CoordinatorKind.name)}__`;

/**
 * The plugin's own files in a folder of their own: the repository can't be a test server's plugin, as Pi Roam's
 * built-in plugins under its `node_modules` would lie inside it. `root` another plugin's repository, flat as this one; `to` a folder
 * there is.
 */
export async function pluginCopy(root = ROOT, to?: string): Promise<string> {
	const copy = to ?? (await mkdtemp(join(tmpdir(), "coordinator-plugin-")));
	for (const name of await readdir(root))
		if (/\.(ts|tsx|css|json|md)$/.test(name) && name !== "package-lock.json")
			await cp(join(root, name), join(copy, name));
	return copy;
}

/** A code mode answer running `code`. */
export function script(code: string): string {
	return callAnswer("codemode", { code });
}

/** A test's server, its owner and its Pi. */
export type World = { readonly t: TestServer; readonly owner: PagePerson; readonly pi: WorkspaceId };

/** The world of server `t`. */
export async function worldOf(t: TestServer): Promise<World> {
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	return { t, owner: await machineOwner(t, context), pi };
}

/** A coordinated workspace: its place, its Coordinator and the coordinator's session. */
export type Tea = {
	readonly place: WorkspaceId;
	readonly coordinator: CoordinatorId;
	readonly session: SessionId;
};

/** Runs `fn` as `who`, over a link signed in as them. */
export async function as<T>({ t }: World, who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** A model whose conversations answer `answers` in turn. */
export async function modelAnswering({ t, owner, pi }: World, answers: readonly string[]): Promise<ModelChoice> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script: answers }, context);
	return { provider, model: ids.model("faux-1"), thinking: "off" };
}

/** New sessions at `place`, or in Pi and in projects made there from now on, start on `model`. */
export async function startOn(world: World, model: ModelChoice, place = world.pi): Promise<void> {
	await as(world, world.owner, async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: place, kind: SessionDefaultsKind.name, from: "here" });
		const { rows } = await until(list, ({ rows }) => rows.length > 0, within("the session defaults", ctx));
		const thing = idOf(SessionDefaultsKind, rows[0]!)!;
		const ref = await ctx.get(SessionDefaultsKind.contract, { workspace: place, thing });
		await withTicks(ref, "edit")!.setFields({ model }, ctx);
	});
}

/** A coordinated workspace named "Tea", made by the owner, its coordinator answering `answers`, once its session is there. */
export async function coordinatorAnswering(
	world: World,
	answers: readonly string[],
	{
		in: parent,
		folder,
		...input
	}: {
		readonly in?: WorkspaceId;
		readonly goal?: string;
		readonly private?: boolean;
		readonly location?: LocationChoiceInput;
		readonly clone?: CloneInput;
		readonly explore?: boolean;
		readonly model?: ModelChoice;
		/** Where its threads work, on the server's own machine. */
		readonly folder?: string;
	} = {},
): Promise<Tea> {
	await startOn(world, await modelAnswering(world, answers));
	const location =
		folder === undefined
			? {}
			: { location: { kind: "folder", location: { machine: await thisMachine(world), folder } } };
	const made = { ...input, ...location };
	return teaAt(world, await makePlace(world, parent ?? world.pi, CoordinatedWorkspace.name, "Tea", made));
}

/** The server's own machine. */
export async function thisMachine({ t }: World): Promise<MachineId> {
	const one = await t.host.get(OneThing, { kind: ThisDevice.name }, context);
	return ids.thing(await until(one.thing, (id) => id !== "", within("this machine", context)), ThisDevice);
}

/** A place of `kind` named `name` in `parent`, made by the owner over their page's link. */
export function makePlace(
	world: World,
	parent: WorkspaceId,
	kind: KindName,
	name: string,
	input: object = {},
): Promise<WorkspaceId> {
	return as(world, world.owner, async (ctx) => {
		const at = withTicks(await ctx.get(Workspace, { workspace: parent }), "make")!;
		return (await at.makeWorkspace({ kind, name, input }, ctx)).workspace;
	});
}

/** The coordinated workspace at `place`, read as the owner once its coordinator's session is made. */
export function teaAt(world: World, place: WorkspaceId): Promise<Tea> {
	return as(world, world.owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: place, kind: CoordinatorKind.name, from: "here" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the Coordinator", ctx))).rows;
		const coordinator = idOf(CoordinatorKind, row!)!;
		const ref = withTicks(await ctx.get(CoordinatorKind.contract, { workspace: place, thing: coordinator }), "read")!;
		const session = (await until(ref.session, (id) => id !== null, within("the coordinator's session", ctx)))!;
		return { place, coordinator, session };
	});
}

/** Runs `fn` on the Coordinator of `tea`, held as `who`. */
export function coordinating<T>(
	world: World,
	who: PagePerson,
	{ place, coordinator }: Tea,
	fn: (ref: Awaited<ReturnType<typeof heldAt>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, who, async (ctx) => fn(await heldAt(place, coordinator, ctx), ctx));
}

/** Coordinator `thing` held at `workspace`. */
function heldAt(workspace: WorkspaceId, thing: CoordinatorId, ctx: Ctx<PiRoamPrincipal>) {
	return ctx.get(CoordinatorKind.contract, { workspace, thing });
}

type Held = Awaited<ReturnType<typeof heldAt>>;
const coordinates = (ref: Held) => withTicks(ref, "coordinate")!;
const reports = (ref: Held) => withTicks(ref, "report")!;

/** Runs `fn` on the Coordinator of `tea` as the coordinator's agent. */
export const coordinatingAs = <T>(
	world: World,
	tea: Tea,
	fn: (ref: ReturnType<typeof coordinates>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
) => asAgent(world, tea, tea.session, async (ref, ctx) => fn(coordinates(ref), ctx));

/** Runs `fn` on the Coordinator of `tea` as the agent of `session`, such as a thread. */
export const reportingAs = <T>(
	world: World,
	tea: Tea,
	session: SessionId,
	fn: (ref: ReturnType<typeof reports>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
) => asAgent(world, tea, session, async (ref, ctx) => fn(reports(ref), ctx));

async function asAgent<T>(
	{ t }: World,
	{ coordinator }: Tea,
	session: SessionId,
	fn: (ref: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await t.client({ kind: "worker", session }, context);
	return client.root(async (ctx) => fn(await heldAt(session, coordinator, ctx), ctx), context);
}

/** Has `session` go on by itself `at` then, after `tries` at its usage limit, `NO_TIME`: it was told to. */
export const limitedUntil = (world: World, tea: Tea, session: SessionId, at: EpochMs, tries = 1) =>
	world.t.host.root(
		async (ctx) => (await ctx.get(LimitStore, {})).put({ coordinator: tea.coordinator, session, tries, at }, ctx),
		context,
	);

/** Has only `limit` threads of `tea` work at once. */
export const limitTo = (world: World, tea: Tea, limit: number) =>
	coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setLimit({ limit }, ctx));

/** What `who` was told happened in `tea`, the newest first, once `test` holds of it. */
export const noticesFor = (
	world: World,
	who: PagePerson,
	tea: Tea,
	test: (all: readonly Notice[]) => boolean,
	what: string,
): Promise<readonly Notice[]> =>
	coordinating(world, who, tea, (ref, ctx) => until(withTicks(ref, "read")!.notices, test, within(what, ctx)));

/** What the owner sees of where the alerts of `tea` go, once `test` holds of it. */
export const alertsFor = (
	world: World,
	tea: Tea,
	test: (alerts: AlertsShown) => boolean,
	what: string,
): Promise<AlertsShown> =>
	coordinating(world, world.owner, tea, async (ref, ctx) => {
		const { alerts } = withTicks(ref, "read")!;
		return (await until(alerts, (now) => now !== null && test(now), within(what, ctx)))!;
	});

/** Makes `workspace` Private, or everyone's again, as its owner. */
export const setPrivate = (world: World, workspace: WorkspaceId, isPrivate: boolean): Promise<void> =>
	as(world, world.owner, async (ctx) => {
		const shares = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
		await shares.setPrivate({ private: isPrivate }, ctx);
	});

/** Pauses all work of `tea`, or has it go on. */
export const pauseAll = (world: World, tea: Tea, paused: boolean) =>
	coordinating(world, world.owner, tea, (ref, ctx) => withTicks(ref, "configure")!.setPaused({ paused }, ctx));

/** What waits at `tea` as `who` reads it, once `test` holds. */
export function queueOf(
	world: World,
	who: PagePerson,
	tea: Tea,
	test: (queue: readonly QueuedWork[]) => boolean,
	what: string,
): Promise<readonly QueuedWork[]> {
	return coordinating(
		world,
		who,
		tea,
		async (ref, ctx) =>
			(await until(withTicks(ref, "read")!.queue, ({ rows }) => test(rows), within(what, ctx))).rows,
	);
}

/** The notes on `tea`'s threads as `who` reads them, once `test` holds. */
export function notesOf(
	world: World,
	who: PagePerson,
	tea: Tea,
	test: (notes: readonly ThreadNote[]) => boolean,
	what: string,
): Promise<readonly ThreadNote[]> {
	return coordinating(
		world,
		who,
		tea,
		async (ref, ctx) =>
			(await until(withTicks(ref, "read")!.threads, ({ rows }) => test(rows), within(what, ctx))).rows,
	);
}

/** The threads' own folders as `who` reads them on `tea`, once `test` holds. */
export function foldersOf(
	world: World,
	who: PagePerson,
	tea: Tea,
	test: (folders: readonly ThreadFolder[]) => boolean,
	what: string,
): Promise<readonly ThreadFolder[]> {
	return coordinating(
		world,
		who,
		tea,
		async (ref, ctx) =>
			(await until(withTicks(ref, "read")!.folders, ({ rows }) => test(rows), within(what, ctx))).rows,
	);
}

/** A new session in `workspace`, made by the owner by hand. */
export function newSession(
	{ t, owner }: World,
	workspace: WorkspaceId,
	name: string,
	input: { readonly model?: ModelChoice; readonly shared?: boolean } = {},
): Promise<SessionId> {
	return t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const args = { workspace, name, input, by };
		return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
	}, context);
}

/** Session `session`'s agent thing and its main conversation. */
async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the agent's main", ctx)))!;
	return { agent, feed: await ctx.get(AgentConversation, { session, conversation: main }) };
}

/** Runs `fn` on session `session`'s agent and main conversation as `who`, as the session's screen holds them. */
export function steering<T>(
	world: World,
	who: PagePerson,
	session: SessionId,
	fn: (held: Awaited<ReturnType<typeof mainOf>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, who, async (ctx) => fn(await mainOf(session, ctx), ctx));
}

/** The model session `session` began with. */
export const modelOf = (world: World, session: SessionId): Promise<ModelChoice | null> =>
	steering(world, world.owner, session, async ({ agent }) => agent.model.value);

/** Has session `session` work in `folder` on the server's own machine from now on, as its owner's doing. */
export async function moveTo(world: World, session: SessionId, folder: string): Promise<void> {
	const machine = await thisMachine(world);
	await steering(world, world.owner, session, ({ agent }, ctx) =>
		withTicks(agent, "configure")!.moveLocation({ location: { machine, folder } }, ctx),
	);
}

/** The folder session `session` works in. */
export const folderIt = (world: World, session: SessionId): Promise<string | undefined> =>
	steering(world, world.owner, session, async ({ agent }) => agent.location.value?.folder);

/** Sends `text` to session `session`'s agent as `who` (the owner), while it works as `whenBusy` says. */
export function say(
	world: World,
	session: SessionId,
	text: string,
	who = world.owner,
	whenBusy: "steer" | "followUp" = "followUp",
): Promise<void> {
	return steering(world, who, session, async ({ feed }, ctx) => {
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy, requestId: uuidv7() }, ctx);
	});
}

/** What `textOf` makes of session `session`'s main conversation, once `test` holds of it. */
function readIn(
	world: World,
	session: SessionId,
	textOf: (entries: readonly EntryRecord[]) => string,
	test: (text: string) => boolean,
	what: string,
): Promise<string> {
	return as(world, world.owner, async (ctx) => {
		const feed = withTicks((await mainOf(session, ctx)).feed, "read")!;
		const read = (view: unknown) => textOf((view as ConversationView | null)?.entries ?? []);
		return read(await until(feed.view, (view) => test(read(view)), within(what, ctx)));
	});
}

/** What session `session`'s main agent is told in the prompt's `section`, this plugin's own, once that began to work. */
export function toldIn(world: World, session: SessionId, section = "coordinator"): Promise<string> {
	const told = (entries: readonly EntryRecord[]) =>
		entries
			.flatMap(({ model = [] }) => model)
			.map((message) => (message.role === "system" ? message.sections?.[section] : undefined))
			.find((text) => text !== undefined) ?? "";
	return readIn(world, session, told, (text) => text !== "", "what it is told");
}

/** Session `session`'s main conversation as text, once `test` holds of it. */
export function saidIn(
	world: World,
	session: SessionId,
	test: (text: string) => boolean,
	what: string,
): Promise<string> {
	const textOf = (entries: readonly EntryRecord[]) => entries.map((entry) => lineOf(entry)).join("\n");
	return readIn(world, session, textOf, test, what);
}

/** An entry as a line: its role, then its words or, for a tool's result, all of it. */
function lineOf(entry: EntryRecord): string {
	return (entry.model ?? []).map((message) => `${message.role}: ${wordsOf(message.content)}`).join("\n");
}

function wordsOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	// Messages' parts: text ones, and calls shown as their JSON.
	return content
		.map((part: { readonly type: string; readonly text?: string }) =>
			part.type === "text" ? part.text : JSON.stringify(part),
		)
		.join("");
}

/** The open questions `who` may answer, once there is one. */
export function questionsFor(world: World, who: PagePerson): Promise<readonly RequestView[]> {
	return as(world, who, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		for (;;) {
			const { rows } = await inbox.actionablePage({ limit: 10 }, ctx);
			if (rows.length > 0) return rows;
			await sleep(50, ctx);
		}
	});
}

/** The coordinated workspaces `who` sees anywhere in Pi, as the app at home lists them: name and path. */
export function listedFor(world: World, who: PagePerson): Promise<readonly string[]> {
	return as(world, who, async (ctx) => {
		const places = await ctx.get(RolePlaces, {
			under: PI_WORKSPACE,
			kind: CoordinatedWorkspace.name,
			containers: false,
			makes: "",
			activity: true,
		});
		const { rows } = await until(places.list, () => true, within("the list", ctx));
		return rows.map(({ path }) => path.map(({ name }) => name).join("/"));
	});
}

/** The sessions right below `place` that `who` sees, by name, the coordinator's among them. */
export function sessionsIn(
	world: World,
	who: PagePerson,
	place: WorkspaceId,
	test: (names: readonly string[]) => boolean,
	what: string,
): Promise<ReadonlyMap<string, SessionId>> {
	return as(world, who, async (ctx) => {
		const { children } = await ctx.get(Workspace, { workspace: place });
		const { rows } = await until(children, (list) => test(list.rows.map(({ name }) => name)), within(what, ctx));
		return new Map(rows.map((row) => [row.name, sessionOf(row.workspace)]));
	});
}

/** A server that has this plugin as people do, in its plugins folder: it can be switched off, and applied when changed. */
export async function installedServer(): Promise<{ readonly t: TestServer; readonly plugin: string }> {
	const dataDir = await mkdtemp(join(tmpdir(), "coordinator-pi-"));
	const plugin = join(dataDir, "plugins", "coordinator");
	await mkdir(plugin, { recursive: true });
	await pluginCopy(ROOT, plugin);
	return { t: await testServer({ dataDir, plugins: [TEST_MODEL_PROVIDER] }, context), plugin };
}

/**
 * Switches this plugin on or off, as someone does while people and agents work. A worker that ends at that moment leaves
 * the switch owed ("write EPIPE"); the same switch asked for again delivers it.
 */
export async function switchPlugin({ t }: World, on: boolean): Promise<void> {
	const runtime = await t.host.registry(ServerRuntime, context);
	const request = { plugins: [coordinatorPlugin.name], on };
	const change = () => runtime.value!.plugins.change({ kind: "switch", request }, context);
	let answer = await change();
	if (answer.kind === "owed") answer = await change();
	if (answer.kind !== "delivered") throw new Error(`could not switch the plugin: ${JSON.stringify(answer)}`);
}

/** Runs `fn` on workspace `workspace` as the owner, who may move, archive and remove what is right below it. */
export function moving<T>(
	world: World,
	workspace: WorkspaceId,
	fn: (at: Awaited<ReturnType<typeof movable>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(world, world.owner, async (ctx) => fn(await movable(workspace, ctx), ctx));
}

async function movable(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	return withTicks(await ctx.get(Workspace, { workspace }), "move")!;
}

/** Waits until `test` holds. */
export async function eventually(test: () => Promise<boolean>, what: string): Promise<void> {
	const end = Date.now() + 30_000;
	while (!(await test())) {
		if (Date.now() > end) throw new Error(`waited for ${what}`);
		await sleep(50, context);
	}
}

/**
 * One sweep, to which what a run said counts as told or missed after `arrivesMs`: at once by default. `longPastMs`: how
 * far back a thread of before is worth a word.
 */
export function swept({ t }: World, arrivesMs = -1_000, longPastMs = 1e9): Promise<void> {
	const looks = { workers: () => t.workers(context), started: new Map(), unread: new Map(), arrivesMs, longPastMs };
	return t.host.root((ctx) => sweep(t.host, new Turns(), looks, ctx), context);
}
