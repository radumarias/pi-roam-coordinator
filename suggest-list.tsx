// What the coordinator suggests, above the threads: each thread it would start, with what it is to do in a line, and for
// who may, starting or dismissing one, or starting all.

import { Button, IconButton } from "@earendil-works/elanor-react";
import { CloseIcon, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import type { Suggestion } from "./contract.ts";
import { messages } from "./messages.ts";
import type { Resolve } from "./overview.tsx";

/** The suggestions; nothing where there are none. */
export function SuggestList({
	suggested,
	decide,
}: {
	readonly suggested: readonly Suggestion[];
	/** What a reader who may start or dismiss them does it with. */
	readonly decide: Resolve | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(decide);
	if (suggested.length === 0) return null;
	const all = () => void action.run((ctx) => decide!.decide({ ids: suggested.map(({ id }) => id), to: "start" }, ctx));
	return (
		<section className={styles.group} data-coordinator-suggestions="">
			<h3 className={styles.heading}>
				{t("suggested")} <span className={styles.count}>{suggested.length}</span>
			</h3>
			{suggested.map((one) => (
				<Suggested decide={decide} key={one.id} one={one} />
			))}
			{decide === undefined || suggested.length < 2 ? null : (
				<div className={styles.acts}>
					<Button
						data-coordinator-suggest-all=""
						density="compact"
						hierarchy="tertiary"
						onClick={all}
						pending={action.pending}
					>
						{t("suggestAll")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** One of them, with Start and Dismiss for who may; why one was refused under them. */
function Suggested({ one, decide }: { readonly one: Suggestion; readonly decide: Resolve | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction(decide);
	const { id, title, line, readOnly } = one;
	const to = (what: "start" | "dismiss") => () =>
		void action.run((ctx) => decide!.decide({ ids: [id], to: what }, ctx));
	return (
		<div className={styles.queued} data-coordinator-suggested={id}>
			<span aria-hidden="true" className={styles.mark} />
			<span className={styles.words}>
				<span className={styles.name}>{title}</span>
				<span className={styles.line}>
					{readOnly ? <span data-coordinator-only-reads="">{t("onlyReads")}</span> : null}
					<span title={line}>{line}</span>
				</span>
			</span>
			{decide === undefined ? null : (
				<>
					<Button
						aria-label={`${t("suggestStart")}: ${title}`}
						data-coordinator-suggest-start={id}
						density="compact"
						disabled={action.pending}
						hierarchy="secondary"
						onClick={to("start")}
					>
						{t("suggestStart")}
					</Button>
					<IconButton
						aria-label={`${t("suggestDismiss")}: ${title}`}
						density="compact"
						disabled={action.pending}
						hierarchy="tertiary"
						onClick={to("dismiss")}
						title={t("suggestDismiss")}
					>
						<CloseIcon />
					</IconButton>
				</>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
