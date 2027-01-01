// A thread's report in the chat, under its thread's name: where it stands in a sentence, the link to the thread; under it
// what the thread made for people, and the whole report for someone who unfolds it.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Collapsible } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ExpandLessIcon, ExpandMoreIcon, useKindIcon, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import styles from "./app.module.css";
import type { Made, Outcome, ReportData } from "./contract.ts";
import { messages } from "./messages.ts";
import { lineOf } from "./words.ts";

const NONE: readonly Made[] = [];

/** How many characters the card's two rows surely hold. */
const ROWS_HOLD = 60;

/** The report's body (see the file's head). */
export function ReportBody({ entry }: EntryRendererProps<ReportData>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [open, setOpen] = useState(false);
	const { thread, outcome, text, made = NONE, quiet } = entry.data;
	const said: Partial<Record<Outcome, string>> = {
		failed: t("reportFailed"),
		missed: t("reportMissed"),
		joined: t("reportJoined"),
	};
	const line = said[outcome] ?? lineOf(text);
	const href = links.href({ kind: "workspace", workspace: thread });
	// A line may be cut by its two rows: then the whole of it is one press away too.
	const more = text.trim() !== line || line.length > ROWS_HOLD;
	return (
		<Collapsible.Root className={styles.report} data-coordinator-report={thread} onOpenChange={setOpen} open={open}>
			<div className={styles.reportLine}>
				{/* Unfolded, the whole report says it: the line would only repeat its start. */}
				<a className={open ? undefined : styles.clamped} href={href}>
					{open ? t("openThread") : line === "" ? t("reportEmpty") : line}
				</a>
				{quiet === true ? <span className={styles.needsNothing}>{t("reportQuiet")}</span> : null}
				{more ? (
					<Collapsible.Trigger aria-label={t(open ? "reportLess" : "reportMore")} className={styles.fold}>
						{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
					</Collapsible.Trigger>
				) : null}
			</div>
			<Collapsible.Panel>
				<Markdown text={text} />
			</Collapsible.Panel>
			{made.length === 0 ? null : (
				<div className={styles.made}>
					{made.map((thing) => (
						<MadeLink key={thing.thing} made={thing} thread={thread} />
					))}
				</div>
			)}
		</Collapsible.Root>
	);
}

/** A document, widget or board of the thread's: opened beside the chat. */
function MadeLink({ made, thread }: { readonly made: Made; readonly thread: SessionId }) {
	const links = useLinks();
	const Icon = useKindIcon()(made.kind);
	return (
		<a data-coordinator-made={made.thing} href={links.href({ kind: "thing", workspace: thread, thing: made.thing })}>
			<Icon />
			<span>{made.name}</span>
		</a>
	);
}
