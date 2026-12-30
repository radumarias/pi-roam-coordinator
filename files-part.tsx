// The files and folders people added, in the Context tab (`FilesPart`): each a link opening it in the panel, and for
// someone who may, Add (picked on a computer Pi works on, or sent there from the device the page is open on), what one is
// for, and taking it off the list.

import { Button, Field, IconButton, Input, Stack, Text } from "@earendil-works/elanor-react";
import { type Context, lastName, pathSegments, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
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
	useHeld,
	useLinks,
	useMessages,
	useSheet,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { FilePicker, FolderPicker } from "@earendil-works/pi-roam/v1/web/files";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useRef, useState } from "react";
import styles from "./app.module.css";
import { type CoordinatorKind, FILE_LONGEST, type ProjectFile } from "./contract.ts";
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
	readonly files: readonly ProjectFile[];
	readonly configure: Configure | undefined;
};

/** The files (see the file's head); nothing where there are none and the reader can't add any. */
export function FilesPart({ workspace, session, files, configure }: FilesPartProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	// Stays when someone takes it off the list, with what is typed there.
	const [opened, setOpened] = useState<ProjectFile>();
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
				<AddFiles close={sheet.close} configure={configure} session={session} workspace={workspace} />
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

/** Adds a file or folder: which computer, where there are several, and where from. */
function AddFiles({
	workspace,
	session,
	configure,
	close,
}: {
	readonly workspace: WorkspaceId;
	readonly session: SessionId;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const done = useCloseWhileShown(close);
	const action = useAction(configure);
	const { machine, machines, choose, folder } = useWhere(workspace, session);
	const [picks, setPicks] = useState<"file" | "folder">();
	const add = async (path: string) => {
		setPicks(undefined);
		if (machine === undefined) return;
		const added = await action.run((ctx) => configure.addFile({ machine, path }, ctx));
		if (added.kind === "done") done();
	};
	if (picks !== undefined && machine !== undefined) {
		const Picker = picks === "file" ? FilePicker : FolderPicker;
		return (
			<Picker
				machine={machine}
				onClose={() => setPicks(undefined)}
				onPick={(path) => void add(path)}
				workspace={session}
				{...(folder === undefined ? {} : { start: folder })}
			/>
		);
	}
	return (
		<SheetFrame onClose={close} title={t("fileAdd")}>
			<Stack align="stretch" gap="medium">
				<Text>{t("fileAddUse")}</Text>
				<RowList>
					{machine === undefined || machines.length < 2 ? null : (
						<PickRow
							data={{ "data-coordinator-file-machine": "" }}
							label={t("fileMachine")}
							onPick={choose}
							options={machines.map(({ machine, name }) => ({ value: machine, label: name }))}
							presentation="dropdown"
							value={machine}
						/>
					)}
					<ActionRow
						data={{ "data-coordinator-file-adds": "file" }}
						disabled={machine === undefined || action.pending}
						Icon={DescriptionIcon}
						label={t("filePick")}
						onChoose={() => setPicks("file")}
					/>
					<ActionRow
						data={{ "data-coordinator-file-adds": "folder" }}
						disabled={machine === undefined || action.pending}
						Icon={FolderIcon}
						label={t("fileFolder")}
						onChoose={() => setPicks("folder")}
					/>
					{machine === undefined ? null : (
						<Upload configure={configure} done={done} key={machine} machine={machine} session={session} />
					)}
				</RowList>
				<ErrorLine text={action.error} />
			</Stack>
		</SheetFrame>
	);
}

/**
 * The computers the reader may reach files on, the one chosen (first where new threads work, else This device), and the
 * folder threads work in there.
 */
function useWhere(workspace: WorkspaceId, session: SessionId) {
	const hold = useMachines(session);
	const nearest = useNearestDefaults(workspace);
	const devices = useThings(session, { kind: ThisDevice });
	const [chosen, choose] = useState<MachineId>();
	const machines = hold.kind === "ready" ? hold.rows.filter(({ access }) => access !== "none") : [];
	const location = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	const own = location?.kind === "folder" ? location.location : location?.kind === "scratch" ? location : undefined;
	const device = devices.kind === "ready" ? devices.rows.at(-1)?.thing : undefined;
	const has = (one: string | undefined) => machines.find(({ machine }) => machine === one)?.machine;
	const machine = has(chosen) ?? has(own?.machine) ?? has(device) ?? machines[0]?.machine;
	const folder =
		location?.kind === "folder" && location.location.machine === machine ? location.location.folder : undefined;
	return { machine, machines, choose, folder };
}

/** Sends files from the device the page is open on to `machine`, into the coordinator's uploads there, and adds them. */
function Upload({
	configure,
	session,
	machine,
	done,
}: {
	readonly configure: Configure;
	readonly session: SessionId;
	readonly machine: MachineId;
	readonly done: () => void;
}) {
	const { t } = useMessages(messages);
	const input = useRef<HTMLInputElement>(null);
	const hold = useHeld(Files, { workspace: session, machine }, []);
	const files = hold.kind === "ready" ? hold.held.plain : undefined;
	const action = useAction(configure);
	const [failed, setFailed] = useState(false);
	const send = async (picked: readonly File[], ctx: Context) => {
		for (const file of picked) {
			const { url, path } = await files!.attach({ name: file.name }, ctx);
			const answer = await fetch(url, { method: "PUT", body: file }).catch(() => undefined);
			if (answer?.ok !== true) return false;
			await configure.addFile({ machine, path, name: file.name }, ctx);
		}
		return true;
	};
	const upload = async (picked: readonly File[]) => {
		if (picked.length === 0) return;
		setFailed(false);
		const sent = await action.run((ctx) => send(picked, ctx));
		if (sent.kind !== "done") return;
		if (sent.value) done();
		else setFailed(true);
	};
	return (
		<>
			<ActionRow
				data={{ "data-coordinator-file-adds": "upload" }}
				disabled={files === undefined || action.pending}
				Icon={UploadFileIcon}
				label={t(action.pending ? "fileUploading" : "fileUpload")}
				onChoose={() => input.current?.click()}
			/>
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
			<ErrorLine text={failed ? t("fileNotUploaded") : action.error} />
		</>
	);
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
				onClick={() => change((ctx) => configure.describeFile({ id, about }, ctx))}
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

/** What the bar over an opened file calls it: as people do, else by its own name. */
export function nameAt(files: readonly ProjectFile[], [machine, ...names]: readonly string[]): string {
	const known = files.find(
		(file) => file.machine === machine && pathSegments(file.path).join("/") === names.join("/"),
	);
	return known?.name ?? lastName(names.at(-1) ?? "");
}
