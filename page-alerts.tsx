// Alerts in the browser (`PageAlerts`), for the page's life: what the reader's coordinators have to tell, shown as the
// system's own notifications while nobody looks at the page, where the reader switched that on in this browser. What was
// there already as the page opened is no news.

import type { EpochMs, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useLinks, useMessages, usePageSlot, useThing } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef } from "react";
import { CoordinatorKind, type Notice } from "./contract.ts";
import { useCoordinators, useOwnCoordinator } from "./coordinators.ts";
import { hearing } from "./heard.ts";
import { isLookedAt, useLookedAt } from "./looked.ts";
import { messages } from "./messages.ts";
import { AlertsHere } from "./slots.ts";

const NOTICES = ["notices"] as const;

/** Shows alerts where the reader wants them here (see the file's head). */
export function PageAlerts() {
	const [isOn] = usePageSlot(AlertsHere);
	return isOn ? <Everywhere /> : null;
}

/** Those of all the reader's coordinators. */
function Everywhere() {
	const all = useCoordinators(false);
	useLookedAt();
	if (all.kind !== "ready") return null;
	return all.rows.map(({ workspace, name }) => <Project key={workspace} name={name} workspace={workspace} />);
}

/** Those of the coordinator in `workspace`, called `name`. */
function Project({ workspace, name }: { readonly workspace: WorkspaceId; readonly name: string }) {
	const { coordinator } = useOwnCoordinator(workspace);
	const hold = useThing(CoordinatorKind, workspace, coordinator, NOTICES);
	const notices = hold.kind === "ready" ? hold.held.data.notices : undefined;
	const { t } = useMessages(messages);
	const links = useLinks();
	const newest = useRef<EpochMs>(undefined);
	const show = async ({ id, event, session, name: thread, text, url }: Notice) => {
		try {
			if (await isLookedAt()) return;
			// Another tab's of the same takes its place.
			const told = new Notification(`${name}: ${t("alertSays", event, thread, url !== "")}`, {
				body: text,
				tag: `${coordinator}:${id}`,
			});
			told.onclick = () => {
				window.focus();
				if (url === "") links.open({ kind: "workspace", workspace: session });
				else window.open(url, "_blank", "noopener");
				told.close();
			};
		} catch {
			// A browser that has none for a page any more; the switch says so where it is set.
		}
	};
	const look = useEffectEvent((now: readonly Notice[]) => {
		const heard = hearing(newest.current, now);
		newest.current = heard.newest;
		for (const one of heard.news) void show(one);
	});
	useEffect(() => {
		if (notices !== undefined) look(notices);
	}, [notices]);
	return null;
}
