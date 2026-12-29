// A thread's pull request as the page shows it: its number, a link to it, and how it stands in a word or two.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import type { ThreadPull } from "./contract.ts";
import { messages } from "./messages.ts";

/** The pull request `pull` (see the file's head). */
export function PullLink({ pull }: { readonly pull: ThreadPull }) {
	const { t } = useMessages(messages);
	const { number, url, title, state, failed, stuck, others } = pull;
	return (
		<span className={styles.pull} data-coordinator-pull={state}>
			<a
				aria-label={`${t("pull", number)}: ${title}`}
				href={url}
				rel="noopener noreferrer"
				target="_blank"
				title={title}
			>
				{t("pull", number)}
			</a>
			<span>{state === "failed" ? t("pullFailed", failed) : t(PULL_WORDS[state])}</span>
			{stuck ? <span data-coordinator-stuck="">{t("pullStuck")}</span> : null}
			{others === 0 ? null : <span title={t("pullOthersWhy")}>{t("pullOthers", others)}</span>}
		</span>
	);
}

const PULL_WORDS = {
	open: "pullOpen",
	draft: "pullDraft",
	running: "pullRunning",
	conflict: "pullConflict",
	changes: "pullChanges",
	approved: "pullApproved",
	landing: "pullLanding",
	merged: "pullMerged",
	closed: "pullClosed",
} as const;
