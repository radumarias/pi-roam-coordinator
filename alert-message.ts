// What an alert says and how a service takes it: its words (`messageOf`), the request for ntfy, Slack and whoever takes
// JSON (`writtenAs`), what may be an address (`addressIn`), and when one that couldn't go is tried again. Pure functions;
// in English, as nobody knows who reads it there.

import { type AlertEvent, type AlertForm, LINE_MAX } from "./contract.ts";
import { messages } from "./messages.ts";
import { cut, lineOf } from "./words.ts";

/** The texts in the first language there is. */
const english = messages.in(undefined);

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

/** The most things an alert names each. */
const NAMED = 10;

/** The longest title, in characters. */
const TITLE_MAX = 200;

/** The longest text, in bytes: ntfy makes a file of what is over 4,096. */
const TEXT_BYTES = 3_000;

/** The longest whole message in Slack's form, in characters: what Discord takes, which refuses a longer one. */
const SLACK_MAX = 2_000;

/** One alert for all of `told` of a project. */
export function messageOf(
	told: readonly Told[],
	{ project, link }: { readonly project: string; readonly link: string },
): Message {
	const says = ({ name, event, isPull = false }: Told) => english("alertSays", event, cut(name, 100), isPull);
	const titled = (title: string) => cut(`${cut(project, 80)}: ${title}`, TITLE_MAX);
	const [one, ...more] = told;
	if (one !== undefined && more.length === 0)
		return { title: titled(says(one)), text: shortened(one.text.trim(), TEXT_BYTES, bytesOf), link: one.link };
	const lines = told
		.slice(0, NAMED)
		.map((each) => cut([says(each), lineOf(each.text)].filter(Boolean).join(": "), LINE_MAX));
	if (told.length > NAMED) lines.push(`and ${told.length - NAMED} more`);
	return {
		title: titled(`${told.length} things for you`),
		text: shortened(lines.join("\n"), TEXT_BYTES, bytesOf),
		link,
	};
}

/** `text` cut so that its `size` is at most `most`. */
function shortened(text: string, most: number, size: (text: string) => number): string {
	let [short, chars] = [text, most];
	while (short !== "" && size(short) > most) {
		short = chars < 1 ? "" : cut(text, chars);
		chars = Math.floor(chars * 0.8);
	}
	return short;
}

const bytesOf = (text: string) => Buffer.byteLength(text);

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
			const [head, foot] = [`*${plain(title)}*`, link === "" ? "" : `<${escaped(link)}|Open>`];
			const most = Math.max(0, SLACK_MAX - head.length - foot.length - 2);
			const lines = [head, plain(shortened(text, most, (short) => plain(short).length)), foot];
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
const escaped = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** `text` so, and calling nobody: Discord does that for a bare `@everyone`. */
const plain = (text: string) => escaped(text).replaceAll("@", "@\u200b");

/** Names only a network of one's own has. */
const INSIDE = /(^|\.)(localhost|localdomain|local|lan|home|internal|intranet|corp|private|home\.arpa|test)$/;

/** An address, and whether its name is one on the internet. */
export type Address = { readonly url: URL; readonly isPublic: boolean };

/**
 * The address `text` is, and whether it is one on the internet: whoever may set one that isn't could reach what only the
 * server does. `undefined` for none, also with a sign-in in it, which people would take for hidden.
 */
export function addressIn(text: string): Address | undefined {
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
