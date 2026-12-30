// Pause and Resume above the threads (`PauseBar`): while all work is paused it says so to everyone, else it is only the
// button of who may pause it.

import { Button, Notice } from "@earendil-works/elanor-react";
import { type Access, ConfirmPopover, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./app.module.css";
import type { CoordinatorKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The bar (see the file's head); nothing for a reader while work goes on. */
export function PauseBar({
	paused,
	atWork,
	configure,
}: {
	readonly paused: boolean;
	/** Whether a thread works: also while paused, where one couldn't be stopped or a person wrote there. */
	readonly atWork: boolean;
	/** The Coordinator as someone who may pause it holds it. */
	readonly configure: Access<typeof CoordinatorKind.contract, "configure"> | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	// Its own: a thread that is slow to stop keeps nobody from having the others go on.
	const resuming = useAction(configure);
	const pause = () => void action.run((ctx) => configure!.setPaused({ paused: true }, ctx));
	if (!paused)
		return configure === undefined ? null : (
			<div className={styles.pause}>
				<div className={styles.acts}>
					<ConfirmPopover
						act={t("pause")}
						data={{ "data-coordinator-pauses": "" }}
						// By the bar, which stays: the paused state shows, and this goes, before all is stopped.
						onConfirm={async () => pause()}
						text={t("pauseText")}
						title={t("pauseTitle")}
						trigger={
							<Button data-coordinator-pause="" density="compact" hierarchy="tertiary" pending={action.pending}>
								{t("pause")}
							</Button>
						}
					/>
				</div>
				<ErrorLine text={action.error} />
			</div>
		);
	return (
		<div className={styles.pause} data-coordinator-paused="">
			<Notice.Root live={false} semantic="warning">
				<Notice.Icon />
				<Notice.Title>{t("pausedNow")}</Notice.Title>
				{configure === undefined ? null : (
					<Notice.Actions>
						{!atWork || action.pending ? null : (
							<Button data-coordinator-pause="" density="compact" hierarchy="tertiary" onClick={pause}>
								{t("pauseRest")}
							</Button>
						)}
						<Button
							data-coordinator-resume=""
							density="compact"
							onClick={() => void resuming.run((ctx) => configure.setPaused({ paused: false }, ctx))}
							pending={resuming.pending}
						>
							{t("resume")}
						</Button>
					</Notice.Actions>
				)}
			</Notice.Root>
			<ErrorLine text={resuming.error ?? action.error} />
		</div>
	);
}
