// Which failures are a model's usage limit, when that resets, and when a run is tried again (`limit.ts`).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { epochOf } from "@earendil-works/pi-roam/v1";
import { againAt, isLimit, resetOf, TRIES_MAX } from "../limit.ts";

const NOW = epochOf(Date.parse("2026-10-22T10:00:00Z"));
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("a usage limit", () => {
	for (const text of [
		"model_error: You have hit your ChatGPT usage limit (plus plan). Try again in ~137 min.",
		'model_error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit. Please try again later."}}',
		"model_error: Server requested 7200s retry delay (max: 60s). 429 Too Many Requests",
		"model_error: 429 Monthly Google AI Ultra allowance reached (resets in 12d 4h).",
		"model_error: You have reached your specified API usage limits. You will regain access on 2026-11-01 at 00:00 UTC.",
		"model_error: 429 Weekly usage limit reached",
		"model_error: 429 Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day",
		"model_error: OpenAI API error (429): 429 Rate limit reached: Limit 30000, Used 29800, Requested 413. Please try again in 426ms.",
		"model_error: Mistral API error (429): Slow down",
		"model_error: Throttling error: Too many tokens, please wait before trying again.",
		"model_error: 429 rate_limit_error: This request would exceed your rate limit. Please reduce the prompt length or the maximum tokens requested, or try again later, or contact sales about billing.",
		"model_error: You exceeded your current quota, please check your plan and billing details. Please retry in 35.1s.",
		"model_error: 429 Rate limit reached for gpt-9. Please try again in 4.2s. You can increase your rate limit by adding a payment method.",
	])
		it(`is known: ${text.slice(13, 60)}`, () => assert.equal(isLimit(text, NOW), true));

	for (const text of [
		"model_error: 401 invalid x-api-key",
		"model_error: overloaded_error",
		"model_error: Your credit balance is too low to access the API",
		'model_error: 429 {"error":{"code":"insufficient_quota","message":"You exceeded your current quota, please check your plan and billing details."}}',
		"model_error: 429 gemini-9 is not available on the Google AI Ultra plan. Choose another model.",
		"model_error: prompt is too long: 250000 tokens > 200000 maximum, the context limit",
		"model_error: 429 You exceeded your current quota, please check your plan and billing details.",
		"model_error: 413 Request size limit exceeded",
		"model_error: OpenAI API error (400): 400 Invalid type for 'input[429].content[0].text': expected a string",
		"model_error: Your request exceeded model token limit: 262144 (requested: 291351)",
		"model_error: 400 image limit exceeded: at most 100 images",
		"model_error: 429 Request too large for gpt-9 on tokens per min: Limit 30000, Requested 41000. Visit https://platform.openai.com/account/rate-limits to learn more.",
		"model_error: 500 Server error, see https://example.com/rate-limits",
		"interrupted: rate limit",
		"The API answers 429 when its rate limit is reached.",
	])
		it(`is none, as waiting changes nothing: ${text.slice(0, 60)}`, () => assert.equal(isLimit(text, NOW), false));
});

describe("when it resets", () => {
	const cases: readonly (readonly [string, number])[] = [
		["Try again in ~137 min.", 137 * MINUTE],
		["Please try again in 6m0s.", 6 * MINUTE],
		["Please try again in 1h2m3.5s.", HOUR + 2 * MINUTE + 3_500],
		["Please try again in 859ms.", 859],
		["Resets in 5h 18m.", 5 * HOUR + 18 * MINUTE],
		["(resets in 12d 4h)", (12 * 24 + 4) * HOUR],
		["Your limit resets in 3 hours and 20 minutes", 3 * HOUR + 20 * MINUTE],
		["Server requested 7200s retry delay (max: 60s).", 2 * HOUR],
		['{"error":{"type":"usage_limit_reached","resets_in_seconds":5400}}', 90 * MINUTE],
		[`{"error":{"resets_at":${(NOW + HOUR) / 1000}}}`, HOUR],
		[`{"headers":{"X-RateLimit-Reset":"${NOW + HOUR}"}}`, HOUR],
		["You will regain access on 2026-10-23 at 00:00 UTC.", 14 * HOUR],
		["resets at 2026-10-22T12:30:00Z", 2.5 * HOUR],
		["Rate limit reached for gpt-5-2025-08-07. Please try again in 6m0s.", 6 * MINUTE],
		["Rate limit for gpt-5-2025-08-07 reached, resets at 2026-10-22T12:30:00Z", 2.5 * HOUR],
		["resets at 2026-10-22T12:30:00+0200", HOUR / 2],
		["Your limit will reset at 2026-10-22 20:00:00", 2 * HOUR],
		["Your limit will reset at 2026-10-22 12:00:00", 2 * HOUR],
		["Rate limit of 50 requests in 5 hours reached, try again in 20 minutes", 20 * MINUTE],
		["Your quota will reset after 26h10m5s.", 26 * HOUR + 10 * MINUTE + 5_000],
	];
	for (const [text, after] of cases)
		it(`is read from "${text.slice(0, 50)}"`, () => assert.equal(resetOf(text, NOW), NOW + after));

	for (const text of [
		"Please try again later.",
		"resets at 3pm",
		"regain access on 2020-01-01 at 00:00 UTC",
		"Try again in 4000 days",
	])
		it(`is unknown for "${text}"`, () => assert.equal(resetOf(text, NOW), undefined));
});

describe("another try", () => {
	it("comes soon after the reset, where that is known", () => {
		const { at } = againAt("Try again in ~137 min.", 1, NOW)!;
		assert.ok(at > NOW + 137 * MINUTE && at <= NOW + 140 * MINUTE);
	});

	it("comes after growing waits where it isn't, and at some time no more", () => {
		const waits = Array.from(
			{ length: TRIES_MAX },
			(_none, tries) => againAt("Try later.", tries + 1, NOW)!.at - NOW,
		);
		assert.deepEqual(
			waits.slice(0, 5),
			[5, 10, 20, 40, 60].map((minutes) => minutes * MINUTE),
		);
		assert.equal(waits.at(-1), HOUR);
		assert.equal(againAt("Try later.", TRIES_MAX + 1, NOW), undefined);
		assert.equal(againAt("Try again in 1 min.", TRIES_MAX + 1, NOW), undefined);
	});

	it("waits longer each time where the time given didn't hold", () => {
		assert.ok(againAt("Try again in 2s.", 3, NOW)!.at >= NOW + 20 * MINUTE);
		assert.ok(againAt("Try again in 2s.", 1, NOW)!.at < NOW + 5 * MINUTE);
	});
});
