// What an alert says and how a service takes it: its words (`messageOf`), the request for ntfy, Slack and whoever takes
// JSON (`writtenAs`), what may be an address (`addressIn`), and when one that couldn't go is tried again. Pure functions;
// in English, as nobody knows who reads it there.

import type { AlertEvent, AlertForm } from "./contract.ts";
import { cut } from "./words.ts";

/** One thing to tell: what happened in the thread `name`, or to its pull request, its words, and where that is (`""`: unknown). */
export type Told = {
	readonly isPull?: boolean;
	readonly event: AlertEvent;
	readonly name: string;
	readonly text: string;
	readonly link: string;
};

/** An alert as people read it. */
export type Message = { readonly title: string; readonly text: string; readonly link: string };

const HOW: Readonly<Record<AlertEvent, string>> = {
	asks: "asks you something",
	fails: "needs help",
	review: "has a pull request ready for review",
	done: "is done",
};

/** The most things an alert names each. */
const NAMED = 10;

/** The longest title, and the longest line of several things, in characters. */
const [TITLE_MAX, LINE_MAX] = [200, 200];

/** The longest text, in bytes: ntfy makes a file of what is over 4,096. */
const TEXT_BYTES = 3_000;

/** One alert for all of `told` of a project. */
export function messageOf(
	told: readonly Told[],
	{ project, link }: { readonly project: string; readonly link: string },
): Message {
	const says = ({ name, event, isPull }: Told) =>
		`${cut(name, 100)} ${event === "fails" && isPull === true ? "can't mend its pull request" : HOW[event]}`;
	const titled = (title: string) => cut(`${cut(project, 80)}: ${title}`, TITLE_MAX);
	const [one, ...more] = told;
	if (one !== undefined && more.length === 0)
		return { title: titled(says(one)), text: inBytes(one.text.trim(), TEXT_BYTES), link: one.link };
	const lines = told
		.slice(0, NAMED)
		.map((each) => cut([says(each), each.text.trim().split("\n")[0]].filter(Boolean).join(": "), LINE_MAX));
	if (told.length > NAMED) lines.push(`and ${told.length - NAMED} more`);
	return { title: titled(`${told.length} things for you`), text: inBytes(lines.join("\n"), TEXT_BYTES), link };
}

/** `text` cut so that it is at most `most` bytes. */
function inBytes(text: string, most: number): string {
	const size = (one: string) => new TextEncoder().encode(one).length;
	let [short, chars] = [text, most];
	while (size(short) > most) {
		short = cut(text, chars);
		chars = Math.floor(chars * 0.8);
	}
	return short;
}

/** What is sent to a service. */
export type Written = { readonly headers: Readonly<Record<string, string>>; readonly body: string };

/** `message` as the service of kind `form` takes it. */
export function writtenAs(form: AlertForm, message: Message): Written {
	const { title, text, link } = message;
	const json = { "Content-Type": "application/json" };
	switch (form) {
		case "ntfy":
			// A header takes plain characters alone.
			return {
				headers: {
					"Content-Type": "text/plain; charset=utf-8",
					Title: headerOf(title),
					...(URL.canParse(link) ? { Click: new URL(link).href } : {}),
				},
				body: text === "" ? title : text,
			};
		case "slack": {
			const lines = [`*${plain(title)}*`, plain(text), link === "" ? "" : `<${plain(link)}|Open>`];
			return { headers: json, body: JSON.stringify({ text: lines.filter((line) => line !== "").join("\n") }) };
		}
		case "json":
			return { headers: json, body: JSON.stringify(message) };
	}
}

/** `text` in a header: as it is where that may be, else encoded as RFC 2047 says, which ntfy reads. */
const headerOf = (text: string) =>
	/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString("base64")}?=`;

/** `text` without what Slack takes for markup. */
const plain = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Names only a network of one's own has. */
const INSIDE = /(^|\.)(localhost|local|lan|home|internal|intranet|corp|private|home\.arpa|test)$/;

/**
 * The address `text` is, and whether it is one on the internet: whoever may set one that isn't could reach what only the
 * server does. `undefined` for none, also with a sign-in in it, which people would take for hidden.
 */
export function addressIn(text: string): { readonly url: URL; readonly isPublic: boolean } | undefined {
	const url = URL.parse(text.trim());
	if (url === null || !/^https?:$/.test(url.protocol) || url.username !== "" || url.password !== "") return undefined;
	const name = url.hostname.replace(/\.$/, "");
	const isNumber = name.startsWith("[") || /^[\d.]+$/.test(name);
	const isPublic = url.protocol === "https:" && name.includes(".") && !isNumber && !INSIDE.test(name);
	return { url, isPublic };
}

/** The kind of service `url` looks like one of. */
export function formOf({ hostname, pathname }: URL): AlertForm {
	if (/^ntfy\./.test(hostname)) return "ntfy";
	// Others that take what Slack does end so, as Discord's.
	if (hostname === "hooks.slack.com" || pathname.endsWith("/slack")) return "slack";
	return "json";
}

const MINUTE = 60_000;

/** After how long each try that failed is made again. */
const AGAIN = [1, 2, 5, 15, 30].map((minutes) => minutes * MINUTE);

/** In how many ms what was tried `tries` times is tried again; `undefined`: no more. */
export const triesAgainIn = (tries: number): number | undefined => AGAIN[tries - 1];
