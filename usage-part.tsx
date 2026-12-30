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
import { costText, type Spent, sumOf, tokensText } from "./spent.ts";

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
	const all = sumOf([...usage.rows, usage.others]);
	if (all.input + all.output === 0) return null;
	return (
		<section className={styles.group} data-coordinator-usage="">
			<RowList>
				<ActionRow
					label={
						<>
							{t("usage")} <span className={styles.count}>{totalText(all.cost, usage.more)}</span>
						</>
					}
					onChoose={() => sheet.open(TABLE)}
				/>
			</RowList>
			{sheet.isOpen(TABLE) ? (
				<SheetFrame onClose={sheet.close} title={t("usage")}>
					<UsageTable all={all} own={own} usage={usage} />
				</SheetFrame>
			) : null}
		</section>
	);
}

/** `cost`; with `more` there are sessions it leaves out. */
const totalText = (cost: number, more: boolean) => `${costText(cost)}${more ? "+" : ""}`;

/** Each session's, those the reader doesn't see together, and all. */
function UsageTable({
	usage: { rows, others, more },
	all,
	own,
}: {
	readonly usage: UsageShown;
	readonly all: Spent;
	readonly own: SessionId | null;
}) {
	const { t } = useMessages(messages);
	const names = useTargetNames({ workspaces: rows.map(({ session }) => session) });
	const nameOf = (session: SessionId) =>
		session === own ? t("coordinator") : (names.workspaces.get(session)?.name ?? t("usageSomething"));
	return (
		<Stack align="stretch" gap="medium">
			<Table.Container>
				<Table.Root aria-label={t("usage")} data-coordinator-usage-table="">
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell scope="col">{t("usageThread")}</Table.HeaderCell>
							{([t("usageRead"), t("usageWritten"), t("usageCost")] as const).map((title) => (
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
						<SpentRow more={more} name={t("usageAll")} spent={all} />
					</Table.Body>
				</Table.Root>
			</Table.Container>
			<Text>{t("usageAbout")}</Text>
		</Stack>
	);
}

/** One line of the table. */
function SpentRow({
	name,
	spent: { input, output, cost },
	more = false,
}: {
	readonly name: string;
	readonly spent: Spent;
	readonly more?: boolean;
}) {
	return (
		<Table.Row>
			<Table.HeaderCell scope="row">{name}</Table.HeaderCell>
			{[tokensText(input), tokensText(output), totalText(cost, more)].map((text, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: always the same three.
				<Table.Cell align="end" key={at} measure="nowrap">
					{text}
				</Table.Cell>
			))}
		</Table.Row>
	);
}
