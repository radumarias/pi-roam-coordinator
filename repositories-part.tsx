// The repositories threads may work in, in the Coordinator's settings (`RepositoriesPart`): each with where it is, opening
// in a sheet where who may says how threads work in it or takes it off the list, and Add, by a folder or from GitHub.

import { Button, Field, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	type Access,
	ActionRow,
	AddIcon,
	ErrorLine,
	RowList,
	RowNote,
	SheetFrame,
	useAction,
	useMessages,
	useSheet,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import styles from "./app.module.css";
import { CLONE_MAX, type CoordinatorKind, type ProjectRepository, SETUP_MAX } from "./contract.ts";
import { useCloseWhileShown } from "./kept.ts";
import { messages } from "./messages.ts";
import { Part } from "./part.tsx";

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** What `RepositoriesPart` takes; without `configure` it only shows. */
type RepositoriesPartProps = {
	readonly workspace: WorkspaceId;
	readonly repositories: readonly ProjectRepository[];
	readonly configure: Configure | undefined;
};

/** The sheets: of a new one, and of one that is there. */
const NEW = "new-repository";
const WHOLE = "repository";

/** The repositories (see the file's head). */
export function RepositoriesPart({ workspace, repositories, configure }: RepositoriesPartProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	// Stays when someone takes it off the list, with what is typed there.
	const [opened, setOpened] = useState<ProjectRepository>();
	return (
		<Part title={t("repositories")} use={t("repositoriesUse")}>
			<RowList>
				{repositories.length === 0 ? <RowNote>{t("repositoriesNone")}</RowNote> : null}
				{repositories.map((one) => (
					<ActionRow
						data={{ "data-coordinator-repository": one.name }}
						key={one.id}
						label={
							<span className={styles.words}>
								<span className={styles.name}>{one.name}</span>
								<span className={styles.line}>
									{one.base === "" ? one.folder : `${one.folder} · ${t("repositoryFrom", one.base)}`}
								</span>
							</span>
						}
						onChoose={() => {
							setOpened(one);
							sheet.open(WHOLE);
						}}
						plain
					/>
				))}
				{configure === undefined ? null : (
					<ActionRow
						data={{ "data-coordinator-repository-add": "" }}
						Icon={AddIcon}
						label={t("repositoryAdd")}
						onChoose={() => sheet.open(NEW)}
					/>
				)}
			</RowList>
			{configure !== undefined && sheet.isOpen(NEW) ? (
				<SheetFrame onClose={sheet.close} title={t("repositoryAdd")}>
					<NewRepository close={sheet.close} configure={configure} workspace={workspace} />
				</SheetFrame>
			) : null}
			{opened !== undefined && sheet.isOpen(WHOLE) ? (
				<SheetFrame onClose={sheet.close} title={opened.name}>
					<WholeRepository close={sheet.close} configure={configure} repository={opened} />
				</SheetFrame>
			) : null}
		</Part>
	);
}

/** Adds one: a folder on a computer, or a project from GitHub, cloned to the usual place. */
function NewRepository({
	workspace,
	configure,
	close,
}: {
	readonly workspace: WorkspaceId;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const done = useCloseWhileShown(close);
	const [folder, setFolder] = useState<Location | null>(null);
	const [project, setProject] = useState("");
	const clones = project.trim() !== "";
	const add = async () => {
		const wanted = clones ? { clone: { repository: project.trim() } } : folder === null ? undefined : { folder };
		if (wanted === undefined) return;
		if ((await action.run((ctx) => configure.addRepository(wanted, ctx))).kind === "done") done();
	};
	return (
		<Stack align="stretch" gap="medium" inert={action.pending}>
			{clones ? null : (
				<RowList>
					<ValueRow
						control={
							<LocationPicker
								empty={messages.message("repositoryFolderNone")}
								look="row"
								onChange={setFolder}
								value={folder}
								workspace={workspace}
							/>
						}
						data={{ "data-coordinator-repository-folder": "" }}
						label={t("repositoryFolder")}
					/>
				</RowList>
			)}
			<Field.Root>
				<Field.Label>{t("repositoryClone")}</Field.Label>
				<Input
					data-coordinator-repository-clone=""
					maxLength={CLONE_MAX}
					onValueChange={setProject}
					placeholder="owner/repository"
					value={project}
				/>
				<Field.Description>{t("repositoryCloneUse")}</Field.Description>
			</Field.Root>
			<ErrorLine text={action.error} />
			<Button
				data-coordinator-repository-save=""
				disabled={!clones && folder === null}
				onClick={() => void add()}
				pending={action.pending}
			>
				{t("repositoryAdds")}
			</Button>
		</Stack>
	);
}

/** One of the list: where it is, how threads work in it, and taking it off. */
function WholeRepository({
	repository,
	configure,
	close,
}: {
	readonly repository: ProjectRepository;
	readonly configure: Configure | undefined;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const done = useCloseWhileShown(close);
	const [base, setBase] = useState(repository.base);
	const [setup, setSetup] = useState(repository.setup);
	const { id, folder } = repository;
	const isOff = configure === undefined || action.pending;
	const change = async (act: (configure: Configure, ctx: Context) => Promise<unknown>) => {
		if (configure === undefined) return;
		if ((await action.run((ctx) => act(configure, ctx))).kind === "done") done();
	};
	return (
		<Stack align="stretch" gap="medium">
			<code className={styles.path}>{folder}</code>
			<Field.Root>
				<Field.Label>{t("workBase")}</Field.Label>
				<Input
					data-coordinator-repository-base=""
					disabled={isOff}
					onValueChange={setBase}
					placeholder={t("workBaseNone")}
					value={base}
				/>
				<Field.Description>{t("workBaseUse")}</Field.Description>
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("workSetup")}</Field.Label>
				<TextArea
					data-coordinator-repository-setup=""
					disabled={isOff}
					maxLength={SETUP_MAX}
					onValueChange={setSetup}
					placeholder="npm ci"
					rows={2}
					value={setup}
				/>
				<Field.Description>{t("workSetupUse")}</Field.Description>
			</Field.Root>
			<ErrorLine text={action.error} />
			{configure === undefined ? null : (
				<>
					<Button
						data-coordinator-repository-save=""
						onClick={() =>
							void change((it, ctx) => it.setRepository({ id, base: base.trim(), setup: setup.trim() }, ctx))
						}
						pending={action.pending}
					>
						{t("save")}
					</Button>
					<Button
						data-coordinator-repository-drop=""
						hierarchy="secondary"
						onClick={() => void change((it, ctx) => it.dropRepository({ id }, ctx))}
						pending={action.pending}
					>
						{t("repositoryDrop")}
					</Button>
					<Text className={styles.line}>{t("repositoryDropHint")}</Text>
				</>
			)}
		</Stack>
	);
}
