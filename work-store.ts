// The store of threads' own branches and folders (`WorkStore`): one row per folder made for a thread, and how each
// Coordinator's threads work on code. Tables of their own, beside the Coordinator's (`store.ts`): what a later version
// of that brings never meets them. A folder's row outlives its Coordinator, until the folder is seen to.

import {
	and,
	arr,
	bool,
	EpochMs,
	eq,
	evolveTable,
	type FacetHost,
	inArray,
	int,
	json,
	lastName,
	method,
	ne,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { CoordinatorId, FolderState } from "./contract.ts";
import { coordinatorPlugin } from "./plugin.ts";
import { FIRST_WORK } from "./work.ts";

/**
 * A thread's folder as stored. `session` is `""` until its session is made; `place` and `machine` where that works,
 * `root` the people's own copy, `inside` where in it the thread works (`""`: at its top), `base` what the branch began
 * at (`""` until it did), `on` the branch it was on last: `branch`, or another it went on to. `added`: git made the
 * folder whole; `prepared`: the set-up command had its turn. `archived` and `private`: how the thread was when last
 * looked at, `deleted`: it is for good. `texts` is what the thread is still to hear, to be said once it can be where it
 * is `due`, else once there is more; `saying` how much of it is being said (0: none), `sent` how much it heard before, `took` the
 * name of the last it was given to hear, `news` what it is to know of its folder; `why`
 * the reason in state `kept` or `failed`, `at` when the state last changed. `repository`: which of the workspace's list it
 * is of (`repository-store.ts`; `""`: its own), `called` its name there. A thread that works in several has a row of each: the others are `beside`
 * the first (its id; `""`: it is the first), which alone hears what is said, and are made ready with it.
 */
export const StoredFolder = obj({
	id: str(),
	coordinator: CoordinatorId,
	place: WorkspaceId,
	session: str(),
	name: str(),
	machine: MachineId,
	root: str(),
	inside: str(),
	folder: str(),
	branch: str(),
	base: str(),
	state: FolderState,
	why: str(),
	prepared: bool(),
	archived: bool(),
	private: bool(),
	deleted: bool(),
	added: bool(),
	on: str(),
	news: str(),
	due: bool(),
	saying: int(),
	texts: arr(str()),
	sent: int(),
	begun: bool(),
	took: str(),
	at: EpochMs,
	beside: str(),
	repository: str(),
	called: str(),
});

/** A thread's folder as stored (see `StoredFolder`). */
export type StoredFolder = Static<typeof StoredFolder>;

/**
 * What a thread is to be told now: all that waits, but where telling was cut off, the same again. The thread may have
 * heard it, and knows it by how much was sent with it.
 */
export function toSay({ texts, saying }: StoredFolder): readonly string[] {
	return saying === 0 ? texts : texts.slice(0, saying);
}

/** Whether a thread was at work already: with what the coordinator told it, or with what people did alone (`begun`). */
export const hasBegun = ({ sent, begun }: Pick<StoredFolder, "sent" | "begun">) => sent > 0 || begun;

/** The one of a thread's folders it works in, which hears for all of them. */
export const firstOf = (folders: readonly StoredFolder[] = []) => folders.find(({ beside }) => beside === "");

/** What the repository of a folder is called: as its folder, or by its name in the list. */
export const calledIn = ({ called, root }: Pick<StoredFolder, "called" | "root">) => called || lastName(root);

/** How a Coordinator's threads work on code (see `WorkSettings`); `setupMachine`: where its set-up command may run. */
const StoredWork = obj({ coordinator: CoordinatorId, base: str(), prefix: str(), setup: str(), setupMachine: str() });

const One = obj({ id: str() });
const Of = obj({ coordinator: CoordinatorId });

/** What may change of a folder with its state or without. */
const FOLDER_CHANGES = {
	base: opt(str()),
	why: opt(str()),
	prepared: opt(bool()),
	archived: opt(bool()),
	private: opt(bool()),
	deleted: opt(bool()),
	added: opt(bool()),
	on: opt(str()),
	news: opt(str()),
	begun: opt(bool()),
	due: opt(bool()),
	saying: opt(int()),
	coordinator: opt(CoordinatorId),
	place: opt(WorkspaceId),
	at: opt(EpochMs),
};

export const WorkStore = coordinatorPlugin.local("work", {
	version: 1,
	params: {},
	members: {
		folders: queries(StoredFolder, {
			one: One,
			/** Those of some threads, a thread's first before those beside it. */
			ofSessions: obj({ sessions: arr(str()) }),
			/** Those with `ids`. */
			named: obj({ ids: arr(str()) }),
			/** What its people see: all but the ones gone. */
			shown: Of,
			/** Those there is something to do about: all but the ones gone. */
			standing: obj({}),
		}),
		settings: queries(StoredWork, { one: Of }),
		add: method(StoredFolder, nul()),
		/** Their session was made. */
		own: method(obj({ ids: arr(str()), session: str() }), nul()),
		change: method(obj({ id: str(), ...FOLDER_CHANGES }), nul()),
		/** Changes the state from the one seen, with what goes with it; `false` where it is another by now. */
		move: method(obj({ id: str(), from: FolderState, to: FolderState, ...FOLDER_CHANGES }), bool()),
		/**
		 * Adds what the thread is to hear, from the coordinator it is under now, and has its folder seen to first. Once: it
		 * may be asked again after a stop, by the same `name`.
		 */
		say: method(obj({ id: str(), text: str(), name: str(), coordinator: CoordinatorId, place: WorkspaceId }), nul()),
		/** The first `count` were said, with `news` if any were; `true` when nothing more is due: the thread is ready. */
		said: method(obj({ id: str(), count: int() }), bool()),
		/** What waits is not to be said until there is more; `true` where something was. */
		callOff: method(One, bool()),
		drop: method(One, nul()),
		/** A session is deleted for good, and with it what is known of a folder that is gone too. */
		forget: method(obj({ session: str() }), nul()),
		set: method(
			obj({
				coordinator: CoordinatorId,
				base: opt(str()),
				prefix: opt(str()),
				setup: opt(str()),
				setupMachine: opt(str()),
			}),
			nul(),
		),
		/** The set-up command was set for `machine`, which threads don't work on any more: it runs nowhere until set again. */
		disown: method(obj({ coordinator: CoordinatorId, machine: str() }), nul()),
		clear: method(Of, nul()),
	},
});

const FoldersV1 = coordinatorPlugin.table("work-folders", {
	version: 1,
	columns: {
		id: str(),
		coordinator: CoordinatorId,
		place: WorkspaceId,
		session: str(),
		name: str(),
		machine: str(),
		root: str(),
		inside: str(),
		folder: str(),
		branch: str(),
		base: str(),
		state: str(),
		why: str(),
		prepared: bool(),
		archived: bool(),
		private: bool(),
		deleted: bool(),
		added: bool(),
		on: str(),
		news: str(),
		due: bool(),
		saying: int(),
		texts: json(arr(str()), { version: 1 }),
		sent: int(),
		at: EpochMs,
	},
	key: ["id"],
	indexes: { by_session: ["session"], by_coordinator: ["coordinator", "id"], by_state: ["state", "id"] },
});

/** Version 2: the name of what it was given to hear last. */
const FoldersV2 = evolveTable(FoldersV1, (table) => table.add("took", str({ default: "" })));

/** Version 3: a thread may work in several repositories. */
const Folders = evolveTable(FoldersV2, (table) =>
	table
		.add("begun", bool({ default: false }))
		.add("beside", str({ default: "" }))
		.add("repository", str({ default: "" }))
		.add("called", str({ default: "" })),
);

const Settings = coordinatorPlugin.table("work-settings", {
	version: 1,
	columns: { coordinator: CoordinatorId, base: str(), prefix: str(), setup: str(), setupMachine: str() },
	key: ["coordinator"],
	indexes: {},
});

/** The states of folders there may be something to do about: all but `gone`. */
const STANDING: readonly FolderState[] = ["making", "preparing", "ready", "failed", "removing", "kept"];

/** Serves `WorkStore` on `host`. */
export function serveWorkStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(WorkStore, (_params, self) => {
		const folders = self.table(Folders);
		const settings = self.table(Settings);
		return {
			folders: self.queries(
				folders,
				// Casts: written by the methods below alone, whose schemas checked them.
				{ map: (row) => ({ ...row, machine: row.machine as MachineId, state: row.state as FolderState }) },
				{
					// The key.
					one: ({ id }: { id: string }) => query(Folders).where((row) => eq(row.id, id)),
					// Index `by_session`; `""` is none yet.
					ofSessions: ({ sessions }: { sessions: string[] }) =>
						query(Folders)
							.where((row) => and(inArray(row.session, sessions), ne(row.session, "")))
							.orderBy((row) => row.beside)
							.orderBy((row) => row.id),
					// The key.
					named: ({ ids }: { ids: string[] }) => query(Folders).where((row) => inArray(row.id, ids)),
					// Index `by_coordinator`.
					shown: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Folders)
							.where((row) => and(eq(row.coordinator, coordinator), inArray(row.state, STANDING)))
							.orderBy((row) => row.id),
					// Index `by_state`: those gone, the most in time, aren't read.
					standing: (_args: Record<never, never>) =>
						query(Folders)
							.where((row) => inArray(row.state, STANDING))
							.orderBy((row) => row.id),
				},
			),
			settings: self.queries(
				settings,
				{ map: (row) => row },
				{
					// The key.
					one: ({ coordinator }: { coordinator: CoordinatorId }) =>
						query(Settings).where((row) => eq(row.coordinator, coordinator)),
				},
			),
			add: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(folders, row);
					return null;
				}, ctx),
			own: ({ ids, session }, ctx) =>
				self.tx(async (tx) => {
					for (const id of ids) tx.update(folders, { id }, { session });
					return null;
				}, ctx),
			change: ({ id, ...changes }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(folders, { id })) !== undefined) tx.update(folders, { id }, changes);
					return null;
				}, ctx),
			move: ({ id, from, to, ...changes }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(folders, { id }))?.state !== from) return false;
					tx.update(folders, { id }, { state: to, ...changes });
					return true;
				}, ctx),
			say: ({ id, text, name, ...at }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(folders, { id });
					if (row !== undefined && row.took !== name) {
						const texts = [...row.texts, text];
						tx.update(folders, { id }, { ...at, texts, took: name, due: true, state: "preparing", why: "" });
					}
					return null;
				}, ctx),
			said: ({ id, count }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(folders, { id });
					if (row === undefined) return true;
					const texts = row.texts.slice(count);
					const due = row.due && texts.length > 0;
					const state = !due && row.state === "preparing" ? "ready" : row.state;
					const news = count === 0 ? row.news : "";
					tx.update(folders, { id }, { texts, due, news, saying: 0, sent: row.sent + count, state });
					if (count > 0)
						tx.updateWhere(folders, (one) => and(eq(one.session, row.session), eq(one.beside, id)), { news: "" });
					return !due;
				}, ctx),
			callOff: ({ id }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(folders, { id }))?.due !== true) return false;
					tx.update(folders, { id }, { due: false });
					return true;
				}, ctx),
			drop: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(folders, key);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(folders, (row) => and(eq(row.session, session), eq(row.state, "gone")));
					tx.updateWhere(folders, (row) => eq(row.session, session), { deleted: true });
					return null;
				}, ctx),
			set: ({ coordinator, ...changes }, ctx) =>
				self.tx(async (tx) => {
					const row = (await tx.get(settings, { coordinator })) ?? {
						coordinator,
						...FIRST_WORK,
						setupMachine: "",
					};
					tx.put(settings, { ...row, ...changes });
					return null;
				}, ctx),
			disown: ({ coordinator, machine }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(settings, { coordinator }))?.setupMachine === machine)
						tx.update(settings, { coordinator }, { setupMachine: "" });
					return null;
				}, ctx),
			clear: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(settings, key);
					return null;
				}, ctx),
		};
	});
}
