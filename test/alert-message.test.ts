// What an alert is and how it is put (`alert-message.ts`): its words, the request each kind of service takes, and which
// addresses are out on the internet.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addressIn, formOf, messageOf, type Told, triesAgainIn, writtenAs } from "../alert-message.ts";

const told = (more: Partial<Told> = {}): Told => ({
	event: "asks",
	name: "Green",
	text: "Oak or pine?",
	link: "https://pi.example/at/w/s1",
	...more,
});
const TEA = { project: "Tea", link: "https://pi.example/at/w/tea" };

describe("an alert's words", () => {
	it("name the project, the thread and what happened, and lead there", () => {
		assert.deepEqual(messageOf([told()], TEA), {
			title: "Tea: Green asks you something",
			text: "Oak or pine?",
			link: "https://pi.example/at/w/s1",
		});
		const titles = (["fails", "review", "done"] as const).map((event) => messageOf([told({ event })], TEA).title);
		assert.deepEqual(titles, [
			"Tea: Green needs help",
			"Tea: Green has a pull request ready for review",
			"Tea: Green is done",
		]);
		const stuck = messageOf([told({ event: "fails", isPull: true })], TEA);
		assert.equal(stuck.title, "Tea: Green can't mend its pull request");
	});

	it("say several things in one, each in a line, and lead to the project", () => {
		const message = messageOf([told(), told({ event: "done", name: "Black", text: "" })], TEA);
		assert.deepEqual(message, {
			title: "Tea: 2 things for you",
			text: "Green asks you something: Oak or pine?\nBlack is done",
			link: TEA.link,
		});
	});

	it("are short, however much there is to say", () => {
		const { title, text } = messageOf([told({ name: "n".repeat(500), text: "é".repeat(5_000) })], TEA);
		assert.ok(title.length <= 200, `${title.length}`);
		assert.ok(new TextEncoder().encode(text).length <= 3_000);
		const many = messageOf(
			Array.from({ length: 50 }, (_, at) => told({ name: `T${at}` })),
			TEA,
		);
		assert.match(many.title, /50 things/);
		assert.ok(many.text.split("\n").length <= 11);
		assert.match(many.text, /and 40 more$/);
	});
});

describe("the request", () => {
	const message = { title: "Tea: Grün asks", text: "Oak <or> pine & ash?", link: "https://pi.example/at/w/s1" };

	it("is plain text with headers for ntfy, and those are plain, too", () => {
		const { headers, body } = writtenAs("ntfy", message);
		assert.equal(body, message.text);
		assert.equal(headers.Click, message.link);
		const [, coded] = /^=\?UTF-8\?B\?(.+)\?=$/.exec(headers.Title!)!;
		assert.equal(Buffer.from(coded!, "base64").toString(), message.title);
		assert.equal(writtenAs("ntfy", { ...message, title: "Tea" }).headers.Title, "Tea");
		// An empty message is one ntfy would call "triggered".
		assert.equal(writtenAs("ntfy", { ...message, title: "Tea", text: "" }).body, "Tea");
	});

	it("can't be given other headers by a thread's name", () => {
		const { headers } = writtenAs("ntfy", { ...message, title: "Tea\r\nX-Evil: 1" });
		assert.doesNotMatch(headers.Title!, /[\r\n]/);
	});

	it("is Slack's text, where nothing a thread says is markup", () => {
		const { headers, body } = writtenAs("slack", { ...message, title: "Tea: <!channel>" });
		assert.equal(headers["Content-Type"], "application/json");
		assert.deepEqual(JSON.parse(body), {
			text: "*Tea: &lt;!channel&gt;*\nOak &lt;or&gt; pine &amp; ash?\n<https://pi.example/at/w/s1|Open>",
		});
	});

	it("calls nobody in Slack's or Discord's channels, whatever a thread quotes", () => {
		const { body } = writtenAs("slack", { ...message, text: "Post @everyone and <@123>?" });
		const { text } = JSON.parse(body);
		assert.doesNotMatch(text, /@everyone|<@|@123/);
		assert.match(text.replaceAll("\u200b", ""), /Post @everyone and &lt;@123&gt;\?/);
	});

	it("is short enough for Discord, which takes 2,000 characters", () => {
		const long = Array.from({ length: 10 }, () => told({ text: "Oak & <pine>? ".repeat(100) }));
		const { text } = JSON.parse(writtenAs("slack", messageOf(long, TEA)).body);
		assert.ok(text.length <= 2_000, `${text.length}`);
		assert.match(text, /^\*Tea: 10 things for you\*\nGreen asks/);
		assert.match(text, /\|Open>$/);
	});

	it("is the message as JSON for anything else", () => {
		assert.deepEqual(JSON.parse(writtenAs("json", message).body), message);
	});

	it("has no link where nobody knows the address people open Pi at", () => {
		const bare = { ...message, link: "" };
		assert.equal("Click" in writtenAs("ntfy", bare).headers, false);
		assert.doesNotMatch(JSON.parse(writtenAs("slack", bare).body).text, /Open/);
	});
});

describe("an address", () => {
	it("is taken for the service it looks like", () => {
		assert.equal(formOf(new URL("https://ntfy.sh/tea")), "ntfy");
		assert.equal(formOf(new URL("https://ntfy.example.com/tea")), "ntfy");
		assert.equal(formOf(new URL("https://hooks.slack.com/services/T/B/x")), "slack");
		assert.equal(formOf(new URL("https://discord.com/api/webhooks/1/x/slack")), "slack");
		assert.equal(formOf(new URL("https://example.com/hook")), "json");
	});

	it("is one on the internet, or one that only this computer or its network has", () => {
		const isPublic = (text: string) => addressIn(text)?.isPublic;
		assert.equal(isPublic(" https://ntfy.sh/tea "), true);
		for (const inside of [
			"http://ntfy.sh/tea",
			"https://localhost/x",
			"https://localhost./x",
			"https://localhost.localdomain/x",
			"https://127.0.0.1/x",
			"https://2130706433/x",
			"https://[::1]/x",
			"https://nas/x",
			"https://nas.local/x",
			"https://nas.lan/x",
			"https://ci.internal/x",
			"https://pi.localhost/x",
			"https://box.home.arpa/x",
		])
			assert.equal(isPublic(inside), false, inside);
	});

	it("is none with a sign-in in it, of another kind or that can't be read", () => {
		for (const none of ["", "ntfy.sh/tea", "ftp://ntfy.sh/tea", "file:///etc/passwd", "https://a:b@ntfy.sh/tea"])
			assert.equal(addressIn(none), undefined, none);
	});
});

it("tries again later and later, for about an hour", () => {
	const waits: number[] = [];
	for (let tries = 1; ; tries++) {
		const wait = triesAgainIn(tries);
		if (wait === undefined) break;
		waits.push(wait);
	}
	assert.deepEqual(
		waits,
		waits.toSorted((a, b) => a - b),
	);
	const minutes = waits.reduce((all, one) => all + one, 0) / 60_000;
	assert.ok(minutes > 40 && minutes < 90, `${minutes}`);
});
