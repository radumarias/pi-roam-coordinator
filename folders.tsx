// What the app shows of threads' own branches and folders: a thread's branch over its conversation, and under the
// threads the folders kept for what is in them, each with why and where, for someone to see to.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import type { ThreadFolder, ThreadPull } from "./contract.ts";
import { messages } from "./messages.ts";
import { PullLink } from "./pull-link.tsx";

/** A thread's branch, what it began at and its pull request; nothing for a thread without a branch. */
export function Branch({
	folder,
	pull,
}: {
	readonly folder: ThreadFolder | undefined;
	readonly pull: ThreadPull | undefined;
}) {
	const { t } = useMessages(messages);
	if (folder === undefined) return null;
	const { branch, base, folder: path, state, why } = folder;
	return (
		<p className={styles.branch} data-coordinator-branch="" title={path}>
			<code>{branch}</code>
			{base === "" ? null : <span>{t("branchFrom", base)}</span>}
			{pull === undefined ? null : <PullLink pull={pull} />}
			{state === "failed" ? <span>{t("folderFailed", why)}</span> : null}
		</p>
	);
}

/** The folders kept though their threads are done; nothing where there are none. */
export function KeptFolders({ folders }: { readonly folders: readonly ThreadFolder[] }) {
	const { t } = useMessages(messages);
	const kept = folders.filter(({ state }) => state === "kept");
	if (kept.length === 0) return null;
	return (
		<section className={styles.group} data-coordinator-kept="">
			<h3 className={styles.heading}>
				{t("keptFolders")} <span className={styles.count}>{kept.length}</span>
			</h3>
			{kept.map(({ name, branch, folder, why }) => (
				<div className={styles.kept} key={folder}>
					<span className={styles.name}>{name}</span>
					<span className={styles.why}>
						{why === "changed" ? t("keptChanged") : why === "commits" ? t("keptCommits") : t("keptUnknown", why)}
					</span>
					<code className={styles.path}>{folder}</code>
					<code className={styles.path}>{branch}</code>
				</div>
			))}
		</section>
	);
}
