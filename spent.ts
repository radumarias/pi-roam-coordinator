// What sessions spent on models (`Spent`): summed from what Pi Durable keeps of each conversation (`spentIn`, on a
// session's worker), added up (`sumOf`) and in words (`costText`, `tokensText`). Pure.

import { int, obj, type Static, str } from "@earendil-works/pi-roam/v1";

/** What was spent: `cost` in millionths of a dollar, tokens read (`input`, `cached` of them kept from before) and written. */
export const SPENT = { cost: int(), input: int(), cached: int(), output: int() };

const Spent = obj(SPENT);

/** What was spent (see `SPENT`). */
export type Spent = Static<typeof Spent>;

/** Nothing spent. */
export const NOTHING_SPENT: Spent = { cost: 0, input: 0, cached: 0, output: 0 };

/** What was spent as agents read it: tokens `read`, those kept from before among them, and `written`. */
export const SpentLook = obj({ cost: str(), read: int(), written: int() });

const MILLION = 1_000_000;

/** What of a model's usage counts here, as Pi Durable keeps it. */
type Usage = {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly cost: { readonly total: number };
};

/** What a conversation spent, by model and by tool (Pi Durable's `UsageState`). */
type Ledger = { readonly models: Readonly<Record<string, Usage>>; readonly tools: Readonly<Record<string, Usage>> };

/** What the conversations with `ledgers` spent together; `undefined`: one that spent nothing yet. */
export function spentIn(ledgers: readonly (Ledger | undefined)[]): Spent {
	const all = ledgers.flatMap((one) => (one ? [...Object.values(one.models), ...Object.values(one.tools)] : []));
	const sum = (of: (usage: Usage) => number) => Math.round(all.reduce((total, usage) => total + of(usage), 0));
	return {
		cost: sum(({ cost }) => cost.total * MILLION),
		input: sum(({ input, cacheRead, cacheWrite }) => input + cacheRead + cacheWrite),
		cached: sum(({ cacheRead }) => cacheRead),
		output: sum(({ output }) => output),
	};
}

/** `all` together. */
export function sumOf(all: readonly Spent[]): Spent {
	return all.reduce(
		(sum, one) => ({
			cost: sum.cost + one.cost,
			input: sum.input + one.input,
			cached: sum.cached + one.cached,
			output: sum.output + one.output,
		}),
		NOTHING_SPENT,
	);
}

/** `cost` in dollars, as people read money: whole ones from a hundred on, and what is less than a cent as that. */
export function costText(cost: number, locale?: string): string {
	const dollars = cost / MILLION;
	if (cost > 0 && dollars < 0.01) return `<${costText(MILLION / 100, locale)}`;
	const digits = dollars >= 99.995 ? 0 : 2;
	const format = { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits };
	return new Intl.NumberFormat(locale, format as Intl.NumberFormatOptions).format(dollars);
}

/** `tokens` in short, such as 1.2M. */
export const tokensText = (tokens: number, locale?: string): string =>
	new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(tokens);

/** `spent` as agents read it. */
export const lookOfSpent = ({ cost, input, output }: Spent): Static<typeof SpentLook> => ({
	cost: costText(cost, "en-US"),
	read: input,
	written: output,
});
