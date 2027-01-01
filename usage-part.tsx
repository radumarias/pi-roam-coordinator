// What the workspace's sessions spent, in the Context tab (`UsagePart`): all together in a row, which opens a table of each,
// the costliest first. Nothing until something was spent.

import { Stack, Table, Text } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	RowList,
	SheetFrame,
	useMessages,
	useSheet,
	useTargetNames,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import { CoordinatorKind, type UsageShown } from "./contract.ts";
import { useOwnCoordinator } from "./coordinators.ts";
import { messages } from "./messages.ts";
import { type Spent, sumOf, withSpent } from "./spent.ts";

/** What it is read by: only where it shows. */
const USAGE = ["usage"] as const;

/** The sheet of the table. */
const TABLE = "usage";

/** What was spent (see the file's head); `own` the coordinator's own session. */
export function UsagePart({ workspace, own }: { readonly workspace: WorkspaceId; readonly own: SessionId | null }) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const hold = useThing(CoordinatorKind, workspace, useOwnCoordinator(workspace).coordinator, USAGE);
	const usage = hold.kind === "ready" ? hold.held.data.usage : null;
	if (usage === null) return null;
	const { all } = usage;
	if (all.input + all.output === 0) return null;
	return (
		<section className={styles.group} data-coordinator-usage="">
			<RowList>
				<ActionRow
					label={
						<>
							{t("usage")} <span className={styles.count}>{t("usageMoney", all.cost)}</span>
						</>
					}
					onChoose={() => sheet.open(TABLE)}
				/>
			</RowList>
			{sheet.isOpen(TABLE) ? (
				<SheetFrame onClose={sheet.close} title={t("usage")}>
					<UsageTable own={own} usage={usage} />
				</SheetFrame>
			) : null}
		</section>
	);
}

/** Each session's, those the reader doesn't see together, and all. */
function UsageTable({ usage: { rows, all }, own }: { readonly usage: UsageShown; readonly own: SessionId | null }) {
	const { t } = useMessages(messages);
	const others = withSpent(all, sumOf(rows), "off");
	const names = useTargetNames({ workspaces: rows.map(({ session }) => session) });
	const nameOf = (session: SessionId) =>
		session === own ? t("coordinator") : (names.workspaces.get(session)?.name ?? t("queuedThread"));
	return (
		<Stack align="stretch" gap="medium">
			<Table.Container>
				<Table.Root aria-label={t("usage")} data-coordinator-usage-table="">
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell scope="col">{t("usageThread")}</Table.HeaderCell>
							{[t("usageRead"), t("usageWritten"), t("usageCost")].map((title) => (
								<Table.HeaderCell align="end" key={title} scope="col">
									{title}
								</Table.HeaderCell>
							))}
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{rows.map((row) => (
							<SpentRow key={row.session} name={nameOf(row.session)} spent={row} />
						))}
						{others.input + others.output === 0 ? null : <SpentRow name={t("usageOthers")} spent={others} />}
						<SpentRow name={t("usageAll")} spent={all} />
					</Table.Body>
				</Table.Root>
			</Table.Container>
			<Text>{t("usageAbout")}</Text>
		</Stack>
	);
}

/** One line of the table. */
function SpentRow({ name, spent: { input, output, cost } }: { readonly name: string; readonly spent: Spent }) {
	const { t } = useMessages(messages);
	return (
		<Table.Row>
			<Table.HeaderCell scope="row">{name}</Table.HeaderCell>
			<Table.Cell align="end" measure="nowrap">
				{t("usageTokens", input)}
			</Table.Cell>
			<Table.Cell align="end" measure="nowrap">
				{t("usageTokens", output)}
			</Table.Cell>
			<Table.Cell align="end" measure="nowrap">
				{t("usageMoney", cost)}
			</Table.Cell>
		</Table.Row>
	);
}
