// The files and folders people added, in the Context tab (`FilesPart`): each a link opening it in the panel, and for
// someone who may, Add (picked on a computer Pi works on, or sent there from the device the page is open on), what one is
// for, and taking it off the list.

import { Button, Field, IconButton, Input, Stack, Text } from "@earendil-works/elanor-react";
import { type Context, pathSegments, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files, messages as filesMessages } from "@earendil-works/pi-roam/v1/files";
import {
	type Access,
	ActionRow,
	AddIcon,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	FolderIcon,
	PickRow,
	RowList,
	SheetFrame,
	UploadFileIcon,
	useAction,
	useErrorText,
	useHeld,
	useLinks,
	useMessages,
	useSheet,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { FilePicker, FolderPicker } from "@earendil-works/pi-roam/v1/web/files";
import { useConversationLocation, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState } from "react";
import styles from "./app.module.css";
import { CoordinatorKind, FILE_LONGEST, FILES_MAX, type ProjectFile } from "./contract.ts";
import { useOwnCoordinator } from "./coordinators.ts";
import { HoldState } from "./hold-state.tsx";
import { useCloseWhileShown } from "./kept.ts";
import { messages } from "./messages.ts";
import { appRoute } from "./route.ts";

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The sheets: of what to add, and of one that is there. */
const ADD = "add-file";
const ABOUT = "about-file";

/** What `FilesPart` takes; without `configure` it only shows. */
type FilesPartProps = {
	readonly workspace: WorkspaceId;
	/** The coordinator's own, from which files are looked at; `null` until it is made. */
	readonly session: SessionId | null;
	readonly configure: Configure | undefined;
};

/** What the files are read by. */
const FILES = ["files"] as const;

/** The Coordinator of `workspace` held for its files alone: only where they show. */
export function useFiles(workspace: WorkspaceId) {
	return useThing(CoordinatorKind, workspace, useOwnCoordinator(workspace).coordinator, FILES);
}

/** The files (see the file's head); nothing where there are none and the reader can't add any. */
export function FilesPart({ workspace, session, configure }: FilesPartProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	// Stays when someone takes it off the list, with what is typed there.
	const [opened, setOpened] = useState<ProjectFile>();
	const hold = useFiles(workspace);
	if (hold.kind !== "ready") return <HoldState hold={hold} />;
	const { files } = hold.held.data;
	if (files.length === 0 && configure === undefined) return null;
	return (
		<section className={styles.group} data-coordinator-files="">
			<h3 className={styles.heading}>
				{t("files")} {files.length === 0 ? null : <span className={styles.count}>{files.length}</span>}
			</h3>
			{files.length === 0 ? <p className={styles.quiet}>{t("filesNone")}</p> : null}
			{files.map((file) => (
				<FileRow
					edit={
						configure === undefined
							? undefined
							: () => {
									setOpened(file);
									sheet.open(ABOUT);
								}
					}
					file={file}
					key={file.id}
					workspace={workspace}
				/>
			))}
			{configure === undefined || session === null ? null : (
				<div className={styles.add}>
					<Button
						data-coordinator-file-add=""
						hierarchy="secondary"
						iconStart={<AddIcon />}
						onClick={() => sheet.open(ADD)}
					>
						{t("fileAdd")}
					</Button>
				</div>
			)}
			{configure !== undefined && session !== null && sheet.isOpen(ADD) ? (
				<AddFiles
					close={sheet.close}
					configure={configure}
					room={FILES_MAX - files.length}
					session={session}
					workspace={workspace}
				/>
			) : null}
			{configure !== undefined && opened !== undefined && sheet.isOpen(ABOUT) ? (
				<SheetFrame onClose={sheet.close} title={opened.name}>
					<AboutFile close={sheet.close} configure={configure} file={opened} />
				</SheetFrame>
			) : null}
		</section>
	);
}

/** One file: its name, what it is for or else where it is, and Change for someone who may. */
function FileRow({
	workspace,
	file,
	edit,
}: {
	readonly workspace: WorkspaceId;
	readonly file: ProjectFile;
	readonly edit: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { machine, path, kind, name, about } = file;
	const piece = appRoute.format({ kind, spot: [machine, ...pathSegments(path)] });
	return (
		<div className={styles.file} data-coordinator-file={name}>
			<a
				className={styles.row}
				href={links.href({ kind: "workspace", workspace }, { kind: "piece", piece })}
				title={path}
			>
				<span className={styles.mark}>{kind === "folder" ? <FolderIcon /> : <DescriptionIcon />}</span>
				<span className={styles.words}>
					<span className={styles.name}>{name}</span>
					<span className={styles.line}>{about === "" ? path : about}</span>
				</span>
			</a>
			{edit === undefined ? null : (
				<IconButton aria-label={t("fileEdit", name)} density="compact" hierarchy="tertiary" onClick={edit}>
					<EditIcon />
				</IconButton>
			)}
		</div>
	);
}

/** A picker at work: of what, on the computer chosen as it opened, and in which folder it began. */
type Picking = { readonly machine: MachineId; readonly kind: ProjectFile["kind"]; readonly start?: string };

/** Adds a file or folder: which computer, where there are several, and where from. */
function AddFiles({
	workspace,
	session,
	room,
	configure,
	close,
}: {
	readonly workspace: WorkspaceId;
	readonly session: SessionId;
	/** How many more there may be. */
	readonly room: number;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const { t: filesText } = useMessages(filesMessages);
	const errorText = useErrorText();
	const done = useCloseWhileShown(close);
	const action = useAction(configure);
	const { machine, machines, choose, folder, known } = useWhere(workspace, session);
	const hold = useHeld(Files, machine === undefined ? undefined : { workspace: session, machine }, []);
	const files = hold.kind === "ready" ? hold.held.plain : undefined;
	const [picker, setPicker] = useState<Picking>();
	const [isSending, setSending] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	/** The computer Upload was pressed for. */
	const sendTo = useRef<MachineId>(undefined);
	// Who goes Back meanwhile wants no more of it: what arrived is on the list.
	const left = useRef(new AbortController());
	useEffect(() => {
		const here = new AbortController();
		left.current = here;
		return () => here.abort();
	}, []);
	const isOff = machine === undefined || files === undefined || action.pending;
	const pick = async (kind: ProjectFile["kind"]) => {
		// A picker shown a folder that is gone goes nowhere else.
		const there = await action.run(async (ctx) => {
			if (folder === undefined) return undefined;
			return (await files?.info({ path: folder }, ctx).catch(() => undefined))?.path;
		});
		if (there.kind !== "busy" && machine !== undefined)
			setPicker({ machine, kind, ...(there.kind === "done" && there.value ? { start: there.value } : {}) });
	};
	const add = async (machine: MachineId, path: string) => {
		setPicker(undefined);
		const added = await action.run((ctx) => configure.addFile({ machine, path }, ctx));
		if (added.kind === "done") done();
	};
	/** Sends `file` to the coordinator's uploads on `machine` and adds it. */
	const send = async (file: File, ctx: Context) => {
		// The computer may be gone since the button was pressed, and another in its place.
		if (machine === undefined || files === undefined || machine !== sendTo.current)
			throw new Error(filesText("uploadFailed"));
		const { url, path } = await files.attach({ name: file.name }, ctx);
		const answer = await fetch(url, { method: "PUT", body: file, signal: left.current.signal }).catch(
			() => undefined,
		);
		if (answer?.ok !== true) throw new Error(filesText("uploadFailed"));
		await configure.addFile({ machine, path, name: file.name }, ctx);
	};
	const upload = async (picked: readonly File[]) => {
		if (picked.length === 0) return;
		setSending(true);
		const sent = await action.run(async (ctx) => {
			// Nothing is sent that there is no room for.
			if (picked.length > room) throw new Error(t("filesFull", FILES_MAX));
			const failed: string[] = [];
			for (const file of picked)
				try {
					left.current.signal.throwIfAborted();
					await send(file, ctx);
				} catch (error) {
					failed.push(`${file.name}: ${errorText(error)}`);
				}
			// The others are on the list, and needn't be picked again.
			if (failed.length > 0) throw new Error(t("fileNotAdded", failed.join("\n")));
		});
		setSending(false);
		if (sent.kind === "done") done();
	};
	if (picker !== undefined) {
		const { kind, machine, ...start } = picker;
		const Picker = kind === "file" ? FilePicker : FolderPicker;
		return (
			<Picker
				machine={machine}
				onClose={() => setPicker(undefined)}
				onPick={(path) => void add(machine, path)}
				workspace={session}
				{...start}
			/>
		);
	}
	return (
		<SheetFrame onClose={isSending ? () => {} : close} title={t("fileAdd")}>
			<Stack align="stretch" gap="medium">
				<Text>{t("fileAddUse")}</Text>
				<RowList>
					{machine === undefined || machines.length < 2 ? null : (
						<PickRow
							data={{ "data-coordinator-file-machine": "" }}
							label={t("fileMachine")}
							onPick={choose}
							options={machines.map(({ machine, name }) => ({ value: machine, label: name }))}
							pending={action.pending}
							presentation="dropdown"
							value={machine}
						/>
					)}
					<ActionRow
						data={{ "data-coordinator-file-adds": "file" }}
						disabled={isOff}
						Icon={DescriptionIcon}
						label={t("filePick")}
						onChoose={() => pick("file")}
					/>
					<ActionRow
						data={{ "data-coordinator-file-adds": "folder" }}
						disabled={isOff}
						Icon={FolderIcon}
						label={t("fileFolder")}
						onChoose={() => pick("folder")}
					/>
					<ActionRow
						data={{ "data-coordinator-file-adds": "upload" }}
						disabled={isOff}
						Icon={UploadFileIcon}
						label={t(isSending ? "fileUploading" : "fileUpload")}
						onChoose={() => {
							sendTo.current = machine;
							input.current?.click();
						}}
					/>
				</RowList>
				<input
					data-coordinator-file-upload=""
					hidden
					multiple
					onChange={(event) => {
						const picked = [...(event.currentTarget.files ?? [])];
						// The same again is news, too.
						event.currentTarget.value = "";
						void upload(picked);
					}}
					ref={input}
					type="file"
				/>
				{known.kind !== "ready" ? (
					<HoldState hold={known} />
				) : machine === undefined ? (
					<Text>{t("noMachine")}</Text>
				) : hold.kind === "ready" ? null : (
					<HoldState hold={hold} />
				)}
				<div className={styles.noteText}>
					<ErrorLine text={action.error} />
				</div>
			</Stack>
		</SheetFrame>
	);
}

/**
 * The computers the reader may reach files on and agents work on, the one chosen (first where threads work: the folder
 * set for them, else where the coordinator itself does), that folder there, and whether they are `known` yet.
 */
function useWhere(workspace: WorkspaceId, session: SessionId) {
	const hold = useMachines(session);
	const nearest = useNearestDefaults(workspace);
	const own = useConversationLocation(session, undefined);
	const [chosen, choose] = useState<MachineId>();
	const machines =
		hold.kind === "ready" ? hold.rows.filter(({ access, agentsWork }) => access !== "none" && agentsWork) : [];
	const set = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	const ownPlace = own.kind === "ready" ? own.chosen : null;
	// Threads with an empty folder each have a computer, but no folder to begin in.
	const at =
		set == null ? ownPlace : set.kind === "folder" ? set.location : { machine: set.machine, folder: undefined };
	const has = (one: MachineId | undefined) => machines.find(({ machine }) => machine === one)?.machine;
	// None is named before it is known where threads work: another would be taken for it.
	const isSettled = nearest.kind !== "loading" && (set != null || own.kind !== "loading");
	const machine = isSettled ? (has(chosen) ?? has(at?.machine) ?? machines[0]?.machine) : undefined;
	const folder = at?.machine === machine ? at?.folder : undefined;
	return { machine, machines, choose, folder, known: isSettled ? hold : ({ kind: "loading" } as const) };
}

/** What `file` is for, and taking it off the list. */
function AboutFile({
	file,
	configure,
	close,
}: {
	readonly file: ProjectFile;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const done = useCloseWhileShown(close);
	const [about, setAbout] = useState(file.about);
	const { id } = file;
	const change = async (act: (ctx: Context) => Promise<unknown>) => {
		if ((await action.run(act)).kind === "done") done();
	};
	return (
		<Stack align="stretch" gap="medium">
			<code className={styles.path}>{file.path}</code>
			<Field.Root>
				<Field.Label>{t("fileAbout")}</Field.Label>
				<Input
					data-coordinator-file-about=""
					disabled={action.pending}
					maxLength={FILE_LONGEST.about}
					onValueChange={setAbout}
					value={about}
				/>
				<Field.Description>{t("fileAboutHint")}</Field.Description>
			</Field.Root>
			<ErrorLine text={action.error} />
			<Button
				data-coordinator-file-save=""
				onClick={() => change((ctx) => configure.describeFile({ id, was: file.about, about }, ctx))}
				pending={action.pending}
			>
				{t("save")}
			</Button>
			<Button
				data-coordinator-file-drop=""
				hierarchy="secondary"
				onClick={() => change((ctx) => configure.dropFile({ id }, ctx))}
				pending={action.pending}
			>
				{t("fileDrop")}
			</Button>
			<Text className={styles.line}>{t("fileDropHint")}</Text>
		</Stack>
	);
}
