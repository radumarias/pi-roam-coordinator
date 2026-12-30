// The schedules in the Coordinator's settings (`SchedulesPart`): each with when it runs and when that is next, opening in
// a sheet where who may changes, switches off or drops it.

import { Button, Field, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import {
	type Access,
	ActionRow,
	AddIcon,
	ConfirmPopover,
	ErrorLine,
	PickRow,
	RowList,
	RowNote,
	SheetFrame,
	SwitchRow,
	useAction,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import styles from "./app.module.css";
import type { CoordinatorKind, Schedule, ScheduleWhole, SetSchedule, When } from "./contract.ts";
import { messages } from "./messages.ts";
import { Part } from "./part.tsx";

/** A Coordinator as Read and as Configure give it. */
type Read = Access<typeof CoordinatorKind.contract, "read">;
type Configure = Access<typeof CoordinatorKind.contract, "configure">;

/** The days of the week as `When` counts them. */
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const WEEKDAYS = [1, 2, 3, 4, 5];

/** The time zone of the reader's computer. */
const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The short name of day `day` of the week. */
const dayName = (day: number, locale: string | undefined) =>
	// 1 January 2024 was a Monday.
	new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(Date.UTC(2024, 0, day));

/** When a schedule runs, and when that is next, in the reader's language and the schedule's own time zone. */
function useWhenText(): (schedule: Schedule) => string {
	const { t, locale } = useMessages(messages);
	const repeats = (when: When) => {
		switch (when.every) {
			case "week": {
				if (when.on.length === DAYS.length) return t("scheduleDaily", when.at);
				if (when.on.join() === WEEKDAYS.join()) return t("scheduleWeekdays", when.at);
				return t("scheduleOnDays", when.on.map((day) => dayName(day, locale)).join(", "), when.at);
			}
			case "month":
				return t("scheduleMonthly", when.day, when.at);
			case "hours":
				return t("scheduleHourly", when.hours);
			case "once":
				return t("scheduleOnce");
		}
	};
	return ({ when, zone, next, on }) => {
		if (!on) return `${repeats(when)} · ${t("scheduleOff")}`;
		const time = new Intl.DateTimeFormat(locale, {
			timeZone: zone,
			weekday: "short",
			day: "numeric",
			month: "short",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
			...(zone === ownZone() ? {} : { timeZoneName: "short" }),
		}).format(next);
		return `${repeats(when)} · ${t("scheduleNext", time)}`;
	};
}

/** What `SchedulesPart` takes; without `configure` it only shows. */
type SchedulesPartProps = {
	readonly schedules: readonly Schedule[];
	readonly read: Read;
	readonly configure: Configure | undefined;
};

/** The sheets of a new schedule and of one that is there. */
const NEW = "new";
const WHOLE = "whole";

/** The schedules, each opening whole, and Add for someone who may. */
export function SchedulesPart({ schedules, read, configure }: SchedulesPartProps) {
	const { t } = useMessages(messages);
	const whenText = useWhenText();
	const sheet = useSheet();
	// The one opened last: its sheet stays when someone drops it, with what is typed there.
	const [opened, setOpened] = useState<Schedule>();
	return (
		<Part title={t("schedules")} use={t("schedulesUse")}>
			<RowList>
				{schedules.length === 0 ? <RowNote>{t("schedulesNone")}</RowNote> : null}
				{schedules.map((one) => (
					<ActionRow
						data={{ "data-coordinator-schedule": one.id }}
						key={one.id}
						label={
							<span className={styles.words}>
								<span className={styles.name}>{one.title}</span>
								<span className={styles.line}>{whenText(one)}</span>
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
						data={{ "data-coordinator-schedule-add": "" }}
						Icon={AddIcon}
						label={t("scheduleAdd")}
						onChoose={() => sheet.open(NEW)}
					/>
				)}
			</RowList>
			{configure !== undefined && sheet.isOpen(NEW) ? (
				<SheetFrame onClose={sheet.close} title={t("scheduleNew")}>
					<ScheduleForm close={sheet.close} configure={configure} />
				</SheetFrame>
			) : null}
			{opened !== undefined && sheet.isOpen(WHOLE) ? (
				<SheetFrame onClose={sheet.close} title={opened.title}>
					<WholeSchedule close={sheet.close} configure={configure} id={opened.id} read={read} />
				</SheetFrame>
			) : null}
		</Part>
	);
}

/** Schedule `id` whole, read as it is opened: what someone changes meanwhile doesn't touch what is typed. */
function WholeSchedule({
	id,
	read,
	configure,
	close,
}: {
	readonly id: string;
	readonly read: Read;
	readonly configure: Configure | undefined;
	readonly close: () => void;
}) {
	const whenText = useWhenText();
	const action = useAction(read);
	const [whole, setWhole] = useState<ScheduleWhole>();
	const load = useEffectEvent(async () => {
		const got = await action.run((ctx) => read.scheduled({ id }, ctx));
		if (got.kind === "done") setWhole(got.value);
	});
	useEffect(() => void load(), []);
	return (
		<Stack align="stretch" gap="medium">
			<ErrorLine text={action.error} />
			{whole === undefined ? null : configure === undefined ? (
				<>
					<Text>{whenText(whole)}</Text>
					<Text className={styles.noteText}>{whole.brief}</Text>
				</>
			) : (
				<ScheduleForm close={close} configure={configure} schedule={whole} />
			)}
		</Stack>
	);
}

/** What the form's fields hold: those of each way to repeat stay while another is chosen. */
type Draft = {
	readonly title: string;
	readonly brief: string;
	readonly every: When["every"];
	readonly on: readonly number[];
	readonly day: string;
	readonly hours: string;
	readonly date: string;
	readonly at: string;
	readonly readOnly: boolean;
	readonly isOn: boolean;
};

/** The fields as `schedule` fills them, or a new one's. */
function draftOf(schedule: ScheduleWhole | undefined): Draft {
	const { title = "", brief = "", when, readOnly = false, on: isOn = true } = schedule ?? {};
	const fields = { every: "week", on: WEEKDAYS, day: "1", hours: "6", date: "", at: "09:00" } as const;
	const set =
		when === undefined
			? {}
			: {
					...when,
					...("day" in when ? { day: `${when.day}` } : {}),
					...("hours" in when ? { hours: `${when.hours}` } : {}),
				};
	return { title, brief, readOnly, isOn, ...fields, ...set } as Draft;
}

/** A whole number from 1 to `most` that `text` is; `undefined` for anything else. */
function numberIn(text: string, most: number): number | undefined {
	const number = /^\d+$/.test(text.trim()) ? Number(text) : 0;
	return number >= 1 && number <= most ? number : undefined;
}

/** What `draft` says of when; `undefined` while that is no time. */
function whenOf({ every, on, day, hours, date, at }: Draft): When | undefined {
	const [, hour, minute] = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(at) ?? [];
	const time = Number(hour) < 24 && Number(minute) < 60 ? `${hour!.padStart(2, "0")}:${minute}` : undefined;
	if (every === "hours") {
		const number = numberIn(hours, 1_000);
		return number === undefined ? undefined : { every, hours: number };
	}
	if (time === undefined) return undefined;
	switch (every) {
		case "week":
			return on.length === 0 ? undefined : { every, on: [...on], at: time };
		case "month": {
			const number = numberIn(day, 31);
			return number === undefined ? undefined : { every, day: number, at: time };
		}
		case "once":
			return /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? { every, date: date.trim(), at: time } : undefined;
	}
}

/** A schedule's fields, saved together: of a new one, by the reader's own clock, or of `schedule`, by the one it has. */
function ScheduleForm({
	schedule,
	configure,
	close,
}: {
	readonly schedule?: ScheduleWhole;
	readonly configure: Configure;
	readonly close: () => void;
}) {
	const { t, locale } = useMessages(messages);
	const action = useAction(configure);
	const [draft, setDraft] = useState(() => draftOf(schedule));
	const zone = schedule?.zone ?? ownZone();
	const shown = useRef(false);
	useEffect(() => {
		shown.current = true;
		return () => {
			shown.current = false;
		};
	}, []);
	// An answer that comes when the reader left already closes no sheet they opened since.
	const done = () => {
		if (shown.current) close();
	};
	const change = (changes: Partial<Draft>) => setDraft((before) => ({ ...before, ...changes }));
	const { title, brief, every, on, readOnly, isOn } = draft;
	const when = whenOf(draft);
	const isWhole = title.trim() !== "" && brief.trim() !== "" && when !== undefined;
	const save = async () => {
		if (when === undefined) return;
		const said = { title: title.trim(), brief, readOnly, on: isOn };
		const saved = await action.run((ctx) => {
			if (schedule === undefined) return configure.schedule({ ...said, when, zone }, ctx);
			return configure.schedule({ id: schedule.id, ...changesTo(schedule, { ...said, when }) }, ctx);
		});
		if (saved.kind === "done") done();
	};
	const typing = (name: "title" | "brief" | "day" | "hours" | "date" | "at") => ({
		"data-coordinator-schedule-field": name,
		disabled: action.pending,
		onValueChange: (text: string) => change({ [name]: text }),
		value: draft[name],
	});
	const toggle = (day: number) =>
		change({ on: on.includes(day) ? on.filter((one) => one !== day) : [...on, day].sort((a, b) => a - b) });
	return (
		<Stack align="stretch" gap="medium">
			<Field.Root>
				<Field.Label>{t("scheduleTitle")}</Field.Label>
				<Input {...typing("title")} autoFocus={schedule === undefined} maxLength={200} />
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("scheduleBrief")}</Field.Label>
				<TextArea {...typing("brief")} rows={5} />
				<Field.Description>{t("scheduleBriefUse")}</Field.Description>
			</Field.Root>
			<RowList>
				<PickRow
					data={{ "data-coordinator-schedule-every": "" }}
					label={t("scheduleWhen")}
					onPick={(picked) => change({ every: picked })}
					options={[
						{ value: "week", label: t("scheduleKindWeek") },
						{ value: "month", label: t("scheduleKindMonth") },
						{ value: "hours", label: t("scheduleKindHours") },
						{ value: "once", label: t("scheduleKindOnce") },
					]}
					presentation="dropdown"
					value={every}
				/>
			</RowList>
			{every === "week" ? (
				<fieldset className={styles.days}>
					<legend className={styles.line}>{t("scheduleDays")}</legend>
					{DAYS.map((day) => (
						<Button
							aria-pressed={on.includes(day)}
							data-coordinator-schedule-day={day}
							density="compact"
							hierarchy={on.includes(day) ? "primary" : "secondary"}
							key={day}
							onClick={() => toggle(day)}
						>
							{dayName(day, locale)}
						</Button>
					))}
				</fieldset>
			) : null}
			{every === "month" ? (
				<Field.Root>
					<Field.Label>{t("scheduleDay")}</Field.Label>
					<Input {...typing("day")} inputMode="numeric" />
				</Field.Root>
			) : null}
			{every === "once" ? (
				<Field.Root>
					<Field.Label>{t("scheduleDate")}</Field.Label>
					<Input {...typing("date")} placeholder="2027-01-31" />
				</Field.Root>
			) : null}
			{every === "hours" ? (
				<Field.Root>
					<Field.Label>{t("scheduleHours")}</Field.Label>
					<Input {...typing("hours")} inputMode="numeric" />
				</Field.Root>
			) : (
				<Field.Root>
					<Field.Label>{t("scheduleAt")}</Field.Label>
					<Input {...typing("at")} placeholder="09:00" />
					<Field.Description>{t("scheduleZoneUse", zone)}</Field.Description>
				</Field.Root>
			)}
			<RowList>
				<SwitchRow
					checked={readOnly}
					data={{ "data-coordinator-schedule-reads": "" }}
					description={t("scheduleReadsUse")}
					label={t("scheduleReads")}
					onChange={(reads) => change({ readOnly: reads })}
				/>
				{schedule === undefined ? null : (
					<SwitchRow
						checked={isOn}
						data={{ "data-coordinator-schedule-on": "" }}
						label={t("scheduleOn")}
						onChange={(isOn) => change({ isOn })}
					/>
				)}
			</RowList>
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				{schedule === undefined ? null : (
					<ConfirmPopover
						act={t("scheduleDrop")}
						data={{ "data-coordinator-schedule-drops": "" }}
						onConfirm={async (ctx) => {
							await configure.unschedule({ id: schedule.id }, ctx);
							done();
						}}
						text={t("scheduleDropText")}
						title={t("scheduleDropTitle")}
						trigger={
							<Button data-coordinator-schedule-drop="" hierarchy="tertiary">
								{t("scheduleDrop")}
							</Button>
						}
					/>
				)}
				<Button
					data-coordinator-schedule-save=""
					disabled={!isWhole}
					onClick={() => void save()}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</Stack>
	);
}

/** What `now` says otherwise than `schedule`: what stays isn't sent, so it takes back nothing others changed meanwhile. */
function changesTo(
	schedule: ScheduleWhole,
	now: Required<Pick<SetSchedule, "title" | "brief" | "readOnly" | "on" | "when">>,
) {
	const names = ["title", "brief", "readOnly", "on", "when"] as const;
	return Object.fromEntries(
		names
			.filter((name) => JSON.stringify(now[name]) !== JSON.stringify(schedule[name]))
			.map((name) => [name, now[name]]),
	) as Partial<SetSchedule>;
}
