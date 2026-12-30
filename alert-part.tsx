// The alerts in the Coordinator's settings (`AlertsPart`): what people are told of, whether this browser shows it, and an
// address it is sent to, which is written in a sheet and never shown again.

import { Button, Field, Input, Stack } from "@earendil-works/elanor-react";
import {
	type Access,
	ActionRow,
	ErrorLine,
	PickRow,
	RowList,
	RowNote,
	SheetFrame,
	SwitchRow,
	useAction,
	useMessages,
	usePageSlot,
	usePublicHref,
	useSheet,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { addressIn, formOf } from "./alert-message.ts";
import styles from "./app.module.css";
import {
	ALERT_EVENTS,
	ALERT_FORMS,
	type AlertEvent,
	type AlertForm,
	type AlertsShown,
	type CoordinatorKind,
} from "./contract.ts";
import { useCloseWhileShown } from "./kept.ts";
import { messages } from "./messages.ts";
import { Part } from "./part.tsx";
import { AlertsHere } from "./slots.ts";

/** A Coordinator as Configure gives it. */
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The sheet of the address. */
const ADDRESS = "address";

/** What `AlertsPart` takes; without `configure` it only shows. */
type AlertsPartProps = { readonly alerts: AlertsShown; readonly configure: Configure | undefined };

/** The part (see the file's head). */
export function AlertsPart({ alerts, configure }: AlertsPartProps) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const { events, to, trouble } = alerts;
	const where = to === "" ? t("alertToNone") : to;
	return (
		<Part title={t("alerts")} use={t("alertsUse")}>
			<EventRows configure={configure} events={events} />
			<RowList>
				<HereRow />
				{configure === undefined ? (
					<ValueRow label={t("alertTo")} value={where} />
				) : (
					<ActionRow
						data={{ "data-coordinator-alert-open": "" }}
						label={
							<span className={styles.words}>
								<span className={styles.name}>{t("alertTo")}</span>
								<span className={styles.line}>{where}</span>
							</span>
						}
						onChoose={() => sheet.open(ADDRESS)}
						plain
					/>
				)}
				{trouble === "" ? null : (
					<RowNote data={{ "data-coordinator-alert-trouble": "" }}>{t("alertTrouble", trouble)}</RowNote>
				)}
			</RowList>
			{configure === undefined || to === "" ? null : <Try configure={configure} />}
			{configure !== undefined && sheet.isOpen(ADDRESS) ? (
				<SheetFrame onClose={sheet.close} title={t("alertTo")}>
					<AddressForm close={sheet.close} configure={configure} to={to} />
				</SheetFrame>
			) : null}
		</Part>
	);
}

/** What people are told of, saved at the switch. */
function EventRows({ events, configure }: Pick<AlertsShown, "events"> & Pick<AlertsPartProps, "configure">) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const set = (event: AlertEvent, on: boolean) => {
		if (configure === undefined) return;
		const now = ALERT_EVENTS.filter((one) => (one === event ? on : events.includes(one)));
		void action.run((ctx) => configure.setAlerts({ events: now }, ctx));
	};
	return (
		<>
			<RowList>
				{ALERT_EVENTS.map((event) => (
					<SwitchRow
						checked={events.includes(event)}
						data={{ "data-coordinator-alert-event": event }}
						disabled={action.pending}
						key={event}
						label={t("alertEvent", event)}
						onChange={configure && ((on) => set(event, on))}
					/>
				))}
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}

/** Whether this browser shows alerts, which it asks the reader for when they are switched on. */
function HereRow() {
	const { t } = useMessages(messages);
	const [isOn, setOn] = usePageSlot(AlertsHere);
	const [why, setWhy] = useState<"alertsHereNone" | "alertsHereRefused">();
	// It has none for a page that isn't at a secure address. Phones' have none for any page, and say so only as one is
	// made.
	const mayShow = typeof Notification !== "undefined" && window.isSecureContext;
	const isAllowed = mayShow && Notification.permission === "granted";
	const turn = async (on: boolean) => {
		setWhy(undefined);
		if (!on) return setOn(false);
		if (!mayShow) return setWhy("alertsHereNone");
		const answer = await Notification.requestPermission();
		if (answer !== "granted") return setWhy("alertsHereRefused");
		try {
			new Notification(t("alertsHere"), { body: t("alertsHereUse") });
			setOn(true);
		} catch {
			setWhy("alertsHereNone");
		}
	};
	return (
		<SwitchRow
			checked={isOn && isAllowed}
			data={{ "data-coordinator-alerts-here": "" }}
			description={t(why ?? "alertsHereUse")}
			label={t("alertsHere")}
			onChange={(on) => void turn(on)}
		/>
	);
}

/** Sends an alert to try whether they arrive. */
function Try({ configure }: { readonly configure: Configure }) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const [isSent, setSent] = useState(false);
	const send = async () => {
		setSent(false);
		setSent((await action.run((ctx) => configure.testAlert({}, ctx))).kind === "done");
	};
	return (
		<div className={styles.tries}>
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				{isSent ? (
					<output className={styles.line} data-coordinator-alert-tested="">
						{t("alertTested")}
					</output>
				) : null}
				<Button
					data-coordinator-alert-test=""
					hierarchy="secondary"
					onClick={() => void send()}
					pending={action.pending}
				>
					{t("alertTest")}
				</Button>
			</div>
		</div>
	);
}

/** Where alerts go: a new address, in place of the one at `to`. */
function AddressForm({
	to,
	configure,
	close,
}: {
	readonly to: string;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(configure);
	const done = useCloseWhileShown(close);
	const [address, setAddress] = useState("");
	const [picked, setPicked] = useState<AlertForm>();
	const url = addressIn(address)?.url;
	const form = picked ?? (url === undefined ? "ntfy" : formOf(url));
	// Where people reach it from elsewhere, once that is known: this page may be open at an address only its computer has.
	const publicHref = usePublicHref();
	const base = publicHref?.("/") ?? window.location.origin;
	const save = async (address: string) => {
		const saved = await action.run((ctx) => configure.setAlerts({ address, form, base }, ctx));
		if (saved.kind === "done") done();
	};
	return (
		<Stack align="stretch" gap="medium">
			<RowNote>{t("alertToUse")}</RowNote>
			<Field.Root>
				<Field.Label>{t("alertAddress")}</Field.Label>
				<Input
					autoComplete="off"
					autoFocus
					data-coordinator-alert-address=""
					disabled={action.pending}
					maxLength={2_000}
					onValueChange={setAddress}
					placeholder="https://ntfy.sh/…"
					type="url"
					value={address}
				/>
				<Field.Description>{t("alertAddressUse")}</Field.Description>
			</Field.Root>
			<RowList>
				<PickRow
					data={{ "data-coordinator-alert-form": "" }}
					label={t("alertForm")}
					onPick={setPicked}
					options={ALERT_FORMS.map((value) => ({ value, label: t("alertFormName", value) }))}
					presentation="dropdown"
					value={form}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				{to === "" ? null : (
					<Button
						data-coordinator-alert-remove=""
						hierarchy="tertiary"
						onClick={() => void save("")}
						pending={action.pending}
					>
						{t("alertRemove")}
					</Button>
				)}
				<Button
					data-coordinator-alert-save=""
					disabled={url === undefined}
					onClick={() => void save(address)}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</Stack>
	);
}
