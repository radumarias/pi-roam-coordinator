// The projects the coordinator may write to without asking, in its settings (`LinksPart`): each opens in a sheet where
// who may has it ask again.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import {
	type Access,
	ActionRow,
	ErrorLine,
	RowList,
	RowNote,
	SheetFrame,
	useAction,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { CoordinatorKind, Link } from "./contract.ts";
import { useCloseWhileShown } from "./kept.ts";
import { messages } from "./messages.ts";
import { Part } from "./part.tsx";

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The sheet of one. */
const ONE = "link";

/** The projects (see the file's head); without `configure` it only shows. */
export function LinksPart({
	links,
	configure,
}: {
	readonly links: readonly Link[];
	readonly configure: Configure | undefined;
}) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const [opened, setOpened] = useState<Link>();
	return (
		<Part title={t("links")} use={t("linksUse")}>
			<RowList>
				{links.length === 0 ? <RowNote>{t("linksNone")}</RowNote> : null}
				{links.map((one) => (
					<ActionRow
						data={{ "data-coordinator-link": one.name }}
						key={one.to}
						label={one.name}
						onChoose={() => {
							setOpened(one);
							sheet.open(ONE);
						}}
						plain
					/>
				))}
			</RowList>
			{opened !== undefined && sheet.isOpen(ONE) ? (
				<SheetFrame onClose={sheet.close} title={opened.name}>
					<Opened close={sheet.close} configure={configure} link={opened} />
				</SheetFrame>
			) : null}
		</Part>
	);
}

/** One of them, and having it ask again. */
function Opened({
	link,
	configure,
	close,
}: {
	readonly link: Link;
	readonly configure: Configure | undefined;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const done = useCloseWhileShown(close);
	const drop = async (configure: Configure) => {
		if ((await action.run((ctx) => configure.dropLink({ to: link.to }, ctx))).kind === "done") done();
	};
	return (
		<Stack align="stretch" gap="medium">
			<Text>{t("linkUse")}</Text>
			<ErrorLine text={action.error} />
			{configure === undefined ? null : (
				<Button data-coordinator-link-drop="" onClick={() => void drop(configure)} pending={action.pending}>
					{t("linkDrop")}
				</Button>
			)}
		</Stack>
	);
}
