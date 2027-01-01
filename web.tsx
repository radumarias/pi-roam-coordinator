// The coordinator plugin on the page: the coordinated workspace's look and make form, the Coordinator's Settings part
// (its goal and limit), the app (a chat beside its threads, or at home the reader's coordinators), its tile on Home,
// how reports and the agents' tools look in a transcript, the browser's alerts and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	CallSplitIcon,
	CheckRow,
	PluginTexts,
	pageHold,
	thingPage,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { entryRenderer, SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { CoordinatorAppView } from "./app.tsx";
import { coordinatorCards } from "./cards.ts";
import {
	COORDINATOR_SWITCHES,
	CoordinatedWorkspace,
	CoordinatorApp,
	CoordinatorKind,
	CoordinatorToolsKind,
	ReportEntry,
} from "./contract.ts";
import { CoordinatorTile } from "./home-tile.tsx";
import { CoordinatorMake } from "./make.tsx";
import { messages } from "./messages.ts";
import { PageAlerts } from "./page-alerts.tsx";
import { coordinatorPlugin } from "./plugin.ts";
import { ReportBody } from "./report-entry.tsx";
import { appRoute, SETTINGS } from "./route.ts";
import { CoordinatorSettings, SETTINGS_READ } from "./settings.tsx";
import { ThreadHeadItem } from "./thread-head.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(PluginTexts, [
		{
			locale: "de",
			plugins: {
				[coordinatorPlugin.name]: {
					title: "Projektkoordinator",
					description:
						"Eine Unterhaltung, die die Arbeit koordiniert: Sie teilt sie in Threads auf, jeder eine eigene Sitzung, " +
						"und alle sehen, welche arbeiten, auf sie warten oder fertig sind.",
				},
			},
		},
	]);
	workspacePage(self, CoordinatedWorkspace, {
		title: messages.message("workspace"),
		icon: CallSplitIcon,
		make: { component: CoordinatorMake },
	});
	thingPage(self, CoordinatorKind, {
		title: messages.message("coordinator"),
		icon: CallSplitIcon,
		views: [],
		configuration: true,
		settings: { component: CoordinatorSettings, read: SETTINGS_READ },
	});
	switchesPage(self, CoordinatorToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CallSplitIcon,
		switches: COORDINATOR_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { make: { label: messages.message("toolMake") } },
	});
	appView(self, {
		id: CoordinatorApp,
		title: messages.message("app"),
		icon: CallSplitIcon,
		component: CoordinatorAppView,
		route: appRoute,
		settingsPiece: SETTINGS,
	});
	self.contribute(SessionParts, [
		{ slot: "header", part: coordinatorPlugin.id("thread-head"), component: ThreadHeadItem },
	]);
	entryRenderer(self, ReportEntry, ReportBody);
	coordinatorCards(self);
	pageHold(self, PageAlerts);
	homePart(self, { slot: "tile", part: coordinatorPlugin.id("tile"), component: CoordinatorTile });
});
