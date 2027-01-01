// The coordinator plugin on a session's worker: a part on the Coordinator of the workspace the session is in (the nearest
// one held, living right above the session). It gives the coordinator's own session the thread tools (`tools.ts`), any
// other session there the tool noting where it stands, each its prompt section (`prompts.ts`), and tells the server
// when a run of the main conversation ended; as it reads it off the conversation (`run-end.ts`).
//
// The coordinator is refused the tools with which it would do work itself (`own-work.ts`), its subagents those that
// change files.
//
// A session elsewhere (also one in a place below the Coordinator's) gets nothing of that, and subagents nothing else:
// they work for their session's main agent. One someone made Private is told where it is; its reports wait until it is shared. Every
// session whose place allows it gets the tool that makes a coordinator (`make-tool.ts`).

import { isDeepStrictEqual } from "node:util";
import {
	agentKind,
	agentTool,
	type Context,
	type Ctx,
	defineFacet,
	isChordError,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sessionOf,
	sleep,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, GenerationTask, hook, type PromptSection, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	getThingWith,
	type HarnessPart,
	type HeldThing,
	type SessionObjects,
	switchedTools,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { serveAtWork } from "./at-work.ts";
import { COORDINATOR_SWITCHES, CoordinatedWorkspace, CoordinatorKind, CoordinatorToolsKind } from "./contract.ts";
import { makeTool } from "./make-tool.ts";
import { serveOwnChat } from "./own-chat.ts";
import { goesElsewhere, heldBack, onlyReads, reaches } from "./own-work.ts";
import {
	coordinatorText,
	exploringText,
	filesText,
	memoryText,
	privateText,
	projectsText,
	repositoriesText,
	threadText,
} from "./prompts.ts";
import { type AskCall, runEnded } from "./run-end.ts";
import { Spending, serveSpending } from "./spending.ts";
import type { Spent } from "./spent.ts";
import { serveThreadMessages } from "./thread-messages.ts";
import { coordinatorTools, listTool, memoryTools, noteTool, proposeTool, quietTool, recallTool } from "./tools.ts";
import { Turns } from "./turns.ts";
import { isMadeFor, needsFolder } from "./work.ts";

type HeldCoordinator = HeldThing<typeof CoordinatorKind>;

/** The namespace of the tool making a coordinator: its workspace kind's agent form. */
const COORDINATORS = {
	name: agentKind(CoordinatedWorkspace.name),
	description: "Coordinators: places where one conversation hands work to threads.",
};

/** The tool that asks a person something. */
const ASK = agentTool(Workspace.name, "ask");

/** The most questions remembered whole: those of the run under way; the history keeps the start of older ones. */
const QUESTIONS_MAX = 50;

export default defineFacet((host, self) => {
	/** Runs are told in the order they ended. */
	const turns = new Turns();
	/** The calls that asked a person something, by their ids: the history cuts long ones, and may have them late. */
	const questions = new Map<string, AskCall>();
	serveThreadMessages(host, (call) => questions.get(call)?.args);
	serveOwnChat(host);
	serveAtWork(host);
	serveSpending(host);
	const asked = hook(ToolTask, {
		beforeTool: (call) => {
			if (call.name !== ASK) return undefined;
			questions.set(call.id, { args: JSON.stringify(call.arguments) });
			for (const oldest of questions.keys()) if (questions.size > QUESTIONS_MAX) questions.delete(oldest);
			return undefined;
		},
		afterTool: (call, { structuredOutput }) => {
			const asked = questions.get(call.id);
			// Cast: the ask tool answers with the request it raised; a refused call with nothing.
			const { request } = (structuredOutput ?? {}) as { readonly request?: string };
			if (asked !== undefined && request !== undefined) questions.set(call.id, { ...asked, request });
			return undefined;
		},
	});
	/** The conversations that have the folder in the run under way: asked once each, before the first tool. */
	const folder: Ready = new Map();
	let here: SessionObjects["here"] | undefined;
	switchedTools(self, CoordinatorToolsKind, [makeTool(() => here)], COORDINATORS);
	switchesTools(self, CoordinatorToolsKind, {
		description: "Which tools for making coordinators the agents of a place have.",
		names: COORDINATOR_SWITCHES,
		seed: "Project coordinator tools",
		// No tool of its own: the place where a part is handed the session's objects, which `make` needs. (A second part
		// on the same kind is refused, and a function for the switched tools came after Pi Roam 1.12.)
		own: (objects) => {
			here = objects.here;
			return [];
		},
	});
	thingHarness(self, CoordinatorKind, (things, objects) => {
		const held = things.at(-1);
		if (held === undefined) return {};
		const part = () => {
			const before = [writing(held), readying(held, objects, folder)];
			return partOf(held, objects, asked, before, ending(held, objects, questions, turns, folder));
		};
		// Sessions deeper within the project are no threads, but the project's.
		if (held.depth !== 1) return { hooks: [staying(held, objects)] };
		const { hooks = [], ...rest } = part();
		return { ...rest, hooks: [...hooks, staying(held, objects), counting(held, objects, turns)] };
	});
});

/** Where a conversation works: where it was moved, else its session's main one, else where the session began. */
async function workedIn(conversation: ConversationKey, { agent }: SessionObjects, ctx: Ctx<PiRoamPrincipal>) {
	const { rows } = await until(agent.settings, () => true, ctx);
	const own = (key: ConversationKey | null) => rows.find((row) => row.conversation === key)?.location;
	return own(conversation) ?? own(agent.main.value) ?? agent.location.value;
}

type Hook = NonNullable<HarnessPart["hooks"]>[number];

/**
 * What a session right below the Coordinator `held` gets, by its role there; `asked` remembers its questions, `before` are
 * a thread's other hooks on its tools (its folder seen to), `ending` tells of its runs.
 */
function partOf(
	held: HeldCoordinator,
	objects: SessionObjects,
	asked: Hook,
	before: Hook[],
	ending: Hook,
): HarnessPart {
	const read = withTicks(held.ref, "read");
	// Not read yet, or taken away: nothing until the grant gives it.
	if (read === undefined) return {};
	const { session, explores } = read;
	const role = roleOf(held, objects);
	// The role follows whose session is the coordinator's, known once it is made, and whether this one is Private.
	const again = againAll(
		againWhen([session], (now) => now),
		againWhen([explores], (now) => now),
		againWhen([objects.here.info], (info) => info.present && info.private),
	);
	switch (role) {
		case "none":
			// Those that keep a thread from doing what it may not stay while the coordinator's session is made again.
			return { again, hooks: before };
		case "private":
			// Its runs too: the coordinator hears of them once the session is shared again.
			return { again, prompt: [sectionOf(held, objects), added(held, objects)], hooks: [asked, ...before, ending] };
		case "coordinator":
			return {
				again,
				description:
					"The workspace's threads: start one for a piece of work, tell it more, look, stop, resolve, change what waits for room, suggest some for people to start, set a schedule for one, write to another project's coordinator. And its notes: read, keep, drop one.",
				tools: [...coordinatorTools(held.thing), ...memoryTools(held.thing)],
				prompt: [
					sectionOf(held, objects),
					added(held, objects),
					repositories(held, objects),
					remembered(held, objects),
					projects(held, objects),
				],
				hooks: [asked, handingOn(objects), ending],
			};
		case "thread":
			return {
				again,
				description:
					"The workspace's coordinator: note in one line where your work stands, or say that a report needs nothing of it. And the workspace's notes: read, keep, drop one.",
				tools: [
					...(explores.value === true
						? [listTool(), proposeTool(held.thing), recallTool(held.thing)]
						: [noteTool(held.thing), quietTool(), ...memoryTools(held.thing)]),
				],
				prompt: [
					sectionOf(held, objects),
					added(held, objects),
					repositories(held, objects),
					remembered(held, objects),
				],
				hooks: [asked, ...before, ending],
			};
	}
}

/**
 * Whether the session is the coordinator's own, one of its threads, one its people made Private, or none of these yet
 * (`none`: no coordinator known).
 */
function roleOf({ ref }: HeldCoordinator, { here }: SessionObjects): "coordinator" | "thread" | "private" | "none" {
	const session = withTicks(ref, "read")?.session.value ?? null;
	const info = here.info.value;
	if (session === null) return "none";
	if (session === sessionOf(info.workspace)) return "coordinator";
	return info.present && info.private ? "private" : "thread";
}

/** The main conversation's section: how the coordinator works, or what a thread is there. */
function sectionOf(held: HeldCoordinator, objects: SessionObjects): PromptSection {
	return {
		key: "coordinator",
		render: ({ conversationId }) => {
			const read = withTicks(held.ref, "read");
			if (read === undefined || !isMain(conversationId, objects)) return undefined;
			const goal = read.goal.value ?? "";
			switch (roleOf(held, objects)) {
				case "none":
					return undefined;
				case "private":
					return privateText({ goal, readOnly: isReading(held) });
				case "coordinator":
					return coordinatorText({ goal });
				case "thread":
					if (read.explores.value === true) return exploringText({ goal });
					return threadText({
						goal,
						isBeside: isMadeFor(read.session.value, objects.agent.location.value?.folder),
						readOnly: isReading(held),
					});
			}
		},
	};
}

/** The main conversation's list of what the workspace remembers: a section of its own, as it changes by itself. */
const remembered = (held: HeldCoordinator, objects: SessionObjects) =>
	listed("workspace_memory", held, objects, async (read, _main, ctx) =>
		memoryText(await until(read.memory, () => true, ctx)),
	);

/** The main conversation's list of the files people added, a section of its own like that. */
const added = (held: HeldCoordinator, objects: SessionObjects) =>
	listed("workspace_files", held, objects, async (read, main, ctx) =>
		filesText(await until(read.files, () => true, ctx), (await workedIn(main, objects, ctx))?.machine),
	);

/** Its list of the repositories threads may work in, by whose conversation it is. */
const repositories = (held: HeldCoordinator, objects: SessionObjects) =>
	listed("workspace_repositories", held, objects, async (read, main, ctx) =>
		repositoriesText(
			await until(read.repositories, () => true, ctx),
			(await workedIn(main, objects, ctx))?.machine,
			roleOf(held, objects) === "coordinator",
		),
	);

/** The coordinator's list of the projects it may write to by itself. */
const projects = (held: HeldCoordinator, objects: SessionObjects) =>
	listed("workspace_projects", held, objects, async (read, _main, ctx) =>
		projectsText(await until(read.links, () => true, ctx)),
	);

/**
 * A section `key` of the main conversation alone, with what `text` makes of the Coordinator (right after a start it may
 * not be known yet, and is waited for).
 */
function listed(
	key: string,
	held: HeldCoordinator,
	objects: SessionObjects,
	text: (
		read: NonNullable<ReturnType<typeof readOf>>,
		main: ConversationKey,
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<string | undefined>,
): PromptSection {
	return {
		key,
		render: ({ conversationId }, context) => {
			const read = readOf(held);
			if (read === undefined || !isMain(conversationId, objects)) return undefined;
			return chord(async (ctx) => text(read, conversationKey(conversationId), ctx), context);
		},
	};
}

/** The Coordinator as Read gives it. */
const readOf = ({ ref }: HeldCoordinator) => withTicks(ref, "read");

/** What is known of the folder, by conversation: a subagent may go on after the main one's run. */
type Ready = Map<string, Promise<string>>;

/**
 * Has a thread's own folder there before a tool works in it: it may have been taken away since the last run. A tool that
 * can't have it is refused with why; those that need none aren't, so its thread can still say so and ask.
 */
function readying(held: HeldCoordinator, objects: SessionObjects, folder: Ready): Hook {
	return hook(ToolTask, {
		beforeTool: async ({ name }, api, context) => {
			if (!needsFolder(name)) return undefined;
			const conversation = String(api.conversationId);
			const asked =
				folder.get(conversation) ??
				chord(async (ctx) => {
					const coordinator = await getThingWith(CoordinatorKind, held.thing, "report", ctx);
					return coordinator.ready({ at: await workedIn(conversationKey(api.conversationId), objects, ctx) }, ctx);
				}, context);
			folder.set(conversation, asked);
			try {
				const news = await asked;
				if (news === "") return undefined;
				folder.set(conversation, Promise.resolve(""));
				return { block: `${news}\n\nNothing was run yet: call it again.` };
			} catch (error) {
				folder.delete(conversation);
				if (isChordError(error, "forbidden")) return undefined;
				throw error;
			}
		},
	});
}

/** Refuses the tools that change files in a thread that only reads, and all that do anything in one asked for a setup; to its subagents too. */
function writing(held: HeldCoordinator): Hook {
	return hook(ToolTask, {
		beforeTool: async ({ name }, _api, context) => {
			const read = withTicks(held.ref, "read");
			if (onlyReads(name, true) === undefined || read === undefined) return undefined;
			// Right after a start neither may be known yet.
			const [reads, explores] = await chord(
				(ctx) => Promise.all([until(read.onlyReads, () => true, ctx), until(read.explores, () => true, ctx)]),
				context,
			);
			const why = reads || explores ? onlyReads(name, explores) : undefined;
			return why === undefined ? undefined : { block: why };
		},
	});
}

/** Keeps Roam's own messages between agents within the project: what goes to another's, people let go (`letters.ts`). */
function staying(held: HeldCoordinator, objects: SessionObjects): Hook {
	return hook(ToolTask, {
		beforeTool: async ({ name, arguments: args }, _api, context) => {
			const session = reaches(name, args);
			if (session === undefined) return undefined;
			const isElsewhere = await chord(async (ctx) => {
				const coordinator = await getThingWith(CoordinatorKind, held.thing, "read", ctx);
				// Cast: any text finds a session or none.
				return coordinator.isElsewhere({ session: session as SessionId }, ctx);
			}, context);
			return isElsewhere ? { block: goesElsewhere(roleOf(held, objects) === "coordinator") } : undefined;
		},
	});
}

/** Whether this session is a thread that only reads. */
const isReading = ({ ref }: HeldCoordinator) => withTicks(ref, "read")?.onlyReads.value === true;

/** Has the coordinator hand work on instead of doing it (see `own-work.ts`). */
function handingOn(objects: SessionObjects): Hook {
	return hook(ToolTask, {
		beforeTool: ({ name }, api) => {
			// Not known yet whose call it is: taken for the coordinator's own.
			const isOwn = objects.agent.main.value === null || isMain(api.conversationId, objects);
			const why = heldBack(name, isOwn);
			return why === undefined ? undefined : { block: why };
		},
	});
}

/** Tells the server of each run of the session's main conversation as it ends. */
function ending(
	held: HeldCoordinator,
	objects: SessionObjects,
	questions: ReadonlyMap<string, AskCall>,
	turns: Turns,
	folder: Ready,
): Hook {
	return hook(GenerationTask, {
		onRunEnd: async (end, api, context) => {
			if (!isMain(api.conversationId, objects)) return;
			folder.clear();
			const reading = runEnded(end, api, questions, context);
			await turns.in("ended", async () => {
				const run = await reading;
				if (run === undefined) return;
				await chord(
					async (ctx) => (await getThingWith(CoordinatorKind, held.thing, "report", ctx)).ended(run, ctx),
					context,
				);
			});
		},
	});
}

/** The longest a run waits until what it spent is counted. */
const COUNT_MS = 3_000;

/** How often what a run spends is counted while it goes on, at most. */
const COUNT_EVERY_MS = 60_000;

/**
 * Tells what the session spent, a subagent's runs too: Roam forgets it. At the end of each run, however it came, and now
 * and then before, as a session that is archived at work has no end of its run; one that archives itself neither, so it
 * is counted once the main conversation's run answered, too. The run waits for those two: what a hook began ends with it.
 */
function counting(held: HeldCoordinator, objects: SessionObjects, turns: Turns): Hook {
	/** What was kept last: several that end at once have one say it for all. */
	let kept: Spent | undefined;
	/** When it was last begun, whatever came of it: a run isn't to wait at each round for a server that is slow. */
	let countedAt = 0;
	const count = (context: Context) => {
		countedAt = Date.now();
		return turns
			.in("spent", () =>
				chord(async (ctx) => {
					const spent = await (await ctx.get(Spending, {})).now({}, ctx);
					if (isDeepStrictEqual(spent, kept)) return;
					const coordinator = await getThingWith(CoordinatorKind, held.thing, "report", ctx);
					kept = (await coordinator.spent(spent, ctx)) ? spent : undefined;
				}, context),
			)
			.catch((error) => reportError("coordinator: counting usage", error, context));
	};
	const awaited = async (context: Context) => {
		await Promise.race([count(context), sleep(COUNT_MS, context)]);
		return undefined;
	};
	return hook(GenerationTask, {
		afterTools: (_assistant, _results, _api, context) =>
			Date.now() - countedAt >= COUNT_EVERY_MS ? awaited(context) : undefined,
		afterRun: (_run, api, context) => (isMain(api.conversationId, objects) ? awaited(context) : undefined),
		onRunEnd: (_end, _api, context) => count(context),
	});
}

/** Whether `conversation` is the session's main one: a subagent works for its session, never for the coordinator. */
function isMain(conversation: Parameters<typeof conversationKey>[0], { agent }: SessionObjects): boolean {
	return agent.main.value === conversationKey(conversation);
}
