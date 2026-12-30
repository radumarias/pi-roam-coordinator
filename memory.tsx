// What every session of a coordinated workspace is told beside its goal, in the Coordinator's Settings part: the
// instructions written at the place, which are Roam's own and edited as it does (`InstructionsPart`), and the notes the
// workspace remembers (`MemoryPart`).

import { Button, Field, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import {
	type Access,
	ActionRow,
	AddIcon,
	ConfirmPopover,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	SheetFrame,
	ThingPart,
	useAction,
	useMakeIn,
	useMessages,
	useSheet,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import styles from "./app.module.css";
import { type CoordinatorKind, MEMORY_LONGEST, type MemoryHead, type MemoryNote } from "./contract.ts";
import { useMayMakeIn } from "./makes.ts";
import { messages } from "./messages.ts";

/** A Coordinator as Read and as Configure give it. */
type Read = Access<typeof CoordinatorKind.contract, "read">;
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** Those written at the place itself. */
const HERE = { kind: InstructionsKind, from: "here" } as const;

/** The instructions at `workspace`, each opening Roam's editor, and the start of the first. */
export function InstructionsPart({
	workspace,
	readOnly,
}: {
	readonly workspace: WorkspaceId;
	readonly readOnly: boolean;
}) {
	const { t } = useMessages(messages);
	const things = useThings(workspace, HERE);
	const makeIn = useMakeIn();
	const action = useAction();
	const mayMake = useMayMakeIn(workspace, InstructionsKind);
	if (things.kind !== "ready" || (things.rows.length === 0 && (readOnly || !mayMake))) return null;
	const write = () =>
		action.run((ctx) => makeIn(workspace, InstructionsKind, { name: t("instructions"), input: {} }, ctx));
	return (
		<Part title={t("instructions")} use={t("instructionsUse")}>
			{things.rows.map((row) => {
				const thing = idOf(InstructionsKind, row);
				return thing === undefined ? null : (
					<ThingPart key={thing} part="Settings" readOnly={readOnly} thing={thing} workspace={workspace} />
				);
			})}
			{things.rows.length > 0 ? null : (
				<Button
					data-coordinator-instructions-write=""
					hierarchy="secondary"
					onClick={write}
					pending={action.pending}
				>
					{t("instructionsWrite")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</Part>
	);
}

/** What `MemoryPart` takes; without `configure` it only shows. */
type MemoryPartProps = {
	readonly notes: readonly MemoryHead[];
	readonly read: Read;
	readonly configure: Configure | undefined;
};

/** The sheets of a new note and of one that is there. */
const NEW = "new";
const WHOLE = "whole";

/** The notes, each opening whole, and Add for someone who may. */
export function MemoryPart({ notes, read, configure }: MemoryPartProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	// The note opened last: its sheet stays when someone drops it, with what is typed there.
	const [name, setName] = useState("");
	return (
		<Part title={t("memory")} use={t("memoryUse")}>
			<RowList>
				{notes.length === 0 ? <RowNote>{t("memoryNone")}</RowNote> : null}
				{notes.map(({ name, summary }) => (
					<ActionRow
						data={{ "data-coordinator-memory-note": name }}
						key={name}
						label={
							<span className={styles.words}>
								<span className={styles.name}>{name}</span>
								<span className={styles.line}>{summary}</span>
							</span>
						}
						onChoose={() => {
							setName(name);
							sheet.open(WHOLE);
						}}
						plain
					/>
				))}
				{configure === undefined ? null : (
					<ActionRow
						data={{ "data-coordinator-memory-add": "" }}
						Icon={AddIcon}
						label={t("memoryAdd")}
						onChoose={() => sheet.open(NEW)}
					/>
				)}
			</RowList>
			{configure !== undefined && sheet.isOpen(NEW) ? (
				<SheetFrame onClose={sheet.close} title={t("memoryNew")}>
					<NoteForm close={sheet.close} configure={configure} />
				</SheetFrame>
			) : null}
			{sheet.isOpen(WHOLE) ? (
				<SheetFrame onClose={sheet.close} title={name}>
					<WholeNote close={sheet.close} configure={configure} name={name} read={read} />
				</SheetFrame>
			) : null}
		</Part>
	);
}

/** Note `name` whole, read as it is opened: what someone changes meanwhile doesn't touch what is typed. */
function WholeNote({
	name,
	read,
	configure,
	close,
}: {
	readonly name: string;
	readonly read: Read;
	readonly configure: Configure | undefined;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(read);
	const [note, setNote] = useState<MemoryNote>();
	const load = useEffectEvent(async () => {
		const got = await action.run((ctx) => read.recall({ name }, ctx));
		if (got.kind === "done") setNote(got.value);
	});
	useEffect(() => void load(), []);
	const by = { person: "memoryByPerson", coordinator: "memoryByCoordinator", thread: "memoryByThread" } as const;
	return (
		<Stack align="stretch" gap="medium">
			<ErrorLine text={action.error} />
			{note === undefined ? null : configure === undefined ? (
				<>
					<Text>{note.summary}</Text>
					<Text className={styles.noteText}>{note.text}</Text>
				</>
			) : (
				<NoteForm close={close} configure={configure} note={note} />
			)}
			{note === undefined ? null : (
				<p className={styles.line}>
					{t(by[note.by])} <TimeAgo at={note.at} />
				</p>
			)}
		</Stack>
	);
}

/** A note's fields, saved together: of a new one, or of `note`, whose name stays. */
function NoteForm({
	note,
	configure,
	close,
}: {
	readonly note?: MemoryNote;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [draft, setDraft] = useState({
		name: note?.name ?? "",
		summary: note?.summary ?? "",
		text: note?.text ?? "",
	});
	const isWhole = Object.values(draft).every((text) => text.trim() !== "");
	const save = async () => {
		const version = note === undefined ? {} : { version: note.version };
		const saved = await action.run((ctx) => configure.remember({ ...draft, ...version }, ctx));
		if (saved.kind === "done") close();
	};
	const field = (name: keyof typeof draft) => ({
		"data-coordinator-memory-field": name,
		maxLength: MEMORY_LONGEST[name],
		onValueChange: (text: string) => setDraft((before) => ({ ...before, [name]: text })),
		value: draft[name],
	});
	return (
		<Stack align="stretch" gap="medium">
			{note === undefined ? (
				<Field.Root>
					<Field.Label>{t("memoryName")}</Field.Label>
					<Input {...field("name")} autoFocus />
				</Field.Root>
			) : null}
			<Field.Root>
				<Field.Label>{t("memorySummary")}</Field.Label>
				<Input {...field("summary")} />
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("memoryText")}</Field.Label>
				<TextArea {...field("text")} rows={8} />
			</Field.Root>
			<ErrorLine text={action.error} />
			<div className={styles.noteActs}>
				{note === undefined ? null : (
					<ConfirmPopover
						act={t("memoryForget")}
						data={{ "data-coordinator-memory-forgets": "" }}
						onConfirm={async (ctx) => {
							await configure.forget({ name: note.name, version: note.version }, ctx);
							close();
						}}
						text={t("memoryForgetText")}
						title={t("memoryForgetTitle")}
						trigger={
							<Button data-coordinator-memory-forget="" hierarchy="tertiary">
								{t("memoryForget")}
							</Button>
						}
					/>
				)}
				<Button
					data-coordinator-memory-save=""
					disabled={!isWhole}
					onClick={() => void save()}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</Stack>
	);
}

/** A titled part of the settings with what it is for. */
function Part({
	title,
	use,
	children,
}: {
	readonly title: string;
	readonly use: string;
	readonly children: ReactNode;
}) {
	return (
		<section>
			<RowHeading>{title}</RowHeading>
			<RowNote>{use}</RowNote>
			{children}
		</section>
	);
}
