// The prices of the API for one million tokens, in dollars, as the official pages gave them.
// On 27 December 2026:
// https://platform.claude.com/docs/en/about-claude/pricing
// https://developers.openai.com/api/docs/pricing
// On 31 December 2026, for the standard tier:
// https://ai.google.dev/gemini-api/docs/pricing
//
// Google bills the tokens of thinking as output. For the models before Gemini 4, it also bills
// the hours that a cache is stored. No record has them, so they are not in an amount.
//
// When a price changes, add an entry with the day it began and keep the old one, so that a
// past cost keeps the price of its day. The first entry of a model also covers the time
// before it.

type Rates = {
  input: number;
  output: number;
  cacheRead: number;
  // Written for some minutes, and written for an hour or more. Absent when the page has
  // none.
  cacheWrite?: number;
  cacheWriteLong?: number;
};

type Price = Rates & {
  // A day, such as "2026-12-27".
  from: string;
  // The rates of a request whose prompt has more tokens than this.
  above?: Rates & { tokens: number };
  // What fast mode multiplies. Absent for a model without a known price for it.
  fast?: number;
};

const from = "2026-12-27";

const rates = (
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite?: number,
  cacheWriteLong?: number,
): Rates => ({ input, output, cacheRead, cacheWrite, cacheWriteLong });

const only = (price: Rates, more?: Omit<Price, keyof Rates | "from">) => [
  { from, ...price, ...more },
];

// From this size, OpenAI has other prices.
const long = (price: Rates) => ({ above: { tokens: 272_000, ...price } });

const astra = only(rates(8, 40, 0.4, 10, 20), long(rates(16, 60, 0.8, 20, 40)));
const sol = only(rates(2, 10, 0.1, 2.5, 5), long(rates(4, 15, 0.2, 5, 10)));

// A price of Google, for each day on which it changes. Without its own price, a write to the
// cache costs the same as the input.
const google = (
  first: [input: number, output: number, cacheRead: number],
  later: Record<string, Rates> = {},
  above?: Price["above"],
): Price[] => {
  const [input, output, cacheRead] = first;
  return [
    {
      ...{ from: "2026-12-31", ...rates(input, output, cacheRead, input) },
      ...(above && { above }),
    },
    ...Object.entries(later).map(([from, price]) => ({ from, ...price })),
  ];
};

const flash = google([0.75, 3.75, 0.075], {
  "2027-01-01": rates(1.5, 7.5, 0.15, 1.5),
});
const gemini3 = google([0.5, 3, 0.05]);
const pro = google(
  [2, 12, 0.2],
  {},
  { tokens: 200_000, ...rates(4, 18, 0.4, 4) },
);
// The day on which writing to the cache of Gemini 4 gets its own price.
const written = "2027-01-12";

const prices: Record<string, Price[]> = {
  "claude-fable-5-2": only(rates(8, 40, 0.2, 10, 16), { fast: 2 }),
  "claude-fable-5-1": only(rates(10, 50, 0.25, 12.5, 20)),
  "claude-fable-5": only(rates(10, 50, 1, 12.5, 20)),
  "claude-opus-5-6": only(rates(4, 20, 0.2, 5, 8), { fast: 2 }),
  "claude-opus-5-5": only(rates(4, 20, 0.2, 5, 8), { fast: 2 }),
  "claude-opus-5": only(rates(5, 25, 0.5, 6.25, 10), { fast: 2 }),
  "claude-opus-4-8": only(rates(5, 25, 0.5, 6.25, 10)),
  "claude-opus-4-7": only(rates(5, 25, 0.5, 6.25, 10)),
  "claude-opus-4-6": only(rates(5, 25, 0.5, 6.25, 10)),
  "claude-opus-4-5": only(rates(5, 25, 0.5, 6.25, 10)),
  "claude-sonnet-5-6": only(rates(2, 10, 0.1, 2.5, 4)),
  "claude-sonnet-5-5": only(rates(2, 10, 0.1, 2.5, 4)),
  "claude-sonnet-5": only(rates(2, 10, 0.2, 2.5, 4)),
  "claude-sonnet-4-6": only(rates(3, 15, 0.3, 3.75, 6)),
  "claude-sonnet-4-5": only(rates(3, 15, 0.3, 3.75, 6)),
  "claude-haiku-5-5": only(rates(0.1, 0.5, 0.01, 0.125, 0.2), {
    above: { tokens: 100_000, ...rates(0.5, 2.5, 0.05, 0.625, 1) },
  }),
  "claude-haiku-4-5": only(rates(1, 5, 0.1, 1.25, 2)),
  "gpt-6.3-astra": astra,
  "gpt-6.2-astra": astra,
  "gpt-6-astra": only(
    rates(10, 50, 1, 12.5, 25),
    long(rates(20, 75, 2, 25, 50)),
  ),
  "gpt-6.2-sol": sol,
  "gpt-6.1-sol": sol,
  "gpt-6-sol": only(rates(2, 10, 0.2, 2.5, 5), long(rates(4, 15, 0.4, 5, 10))),
  "gpt-6.1-terra": only(
    rates(1, 5, 0.05, 1.25, 2.5),
    long(rates(2, 7.5, 0.1, 2.5, 5)),
  ),
  "gpt-6-luna": only(
    rates(0.1, 0.5, 0.01, 0.125, 0.25),
    long(rates(0.2, 0.75, 0.02, 0.25, 0.5)),
  ),
  "gpt-5.6-sol": only(
    rates(5, 30, 0.5, 6.25, 12.5),
    long(rates(10, 45, 1, 12.5, 25)),
  ),
  "gpt-5.6-terra": only(
    rates(2, 12, 0.2, 2.5, 5),
    long(rates(4, 18, 0.4, 5, 10)),
  ),
  "gpt-5.6-luna": only(
    rates(0.2, 1.2, 0.02, 0.25, 0.5),
    long(rates(0.4, 1.8, 0.04, 0.5, 1)),
  ),
  "gpt-5.5": only(rates(5, 30, 0.5), long(rates(10, 45, 1))),
  "gpt-5.4": only(rates(2.5, 15, 0.25), long(rates(5, 22.5, 0.5))),
  "gpt-5.4-mini": only(rates(0.75, 4.5, 0.075)),
  "gpt-5.3-codex": only(rates(1.75, 14, 0.175)),
  "gemini-4-carbon": google([4, 20, 0.2], {
    [written]: rates(4, 20, 0.2, 5),
  }),
  "gemini-4-neon": google([3, 15, 0.15], {
    [written]: rates(3, 15, 0.15, 3.75),
  }),
  "gemini-4-hydrogen": google([1.5, 7.5, 0.075], {
    [written]: rates(1.5, 7.5, 0.075, 1.875),
  }),
  // The page does not say if it is a Gemini 4 model, so its writes keep their price.
  "gemini-helium": google([1.5, 7.5, 0.075]),
  "gemini-3.8-flash": flash,
  "gemini-3.6-flash": flash,
  "gemini-3.5-flash-lite": google([0.3, 2.5, 0.03]),
  "gemini-3.1-flash-lite": google([0.25, 1.5, 0.025]),
  "gemini-3.1-pro": pro,
  "gemini-3.1-pro-preview": pro,
  "gemini-3-flash": gemini3,
  "gemini-3-flash-preview": gemini3,
  "gemini-2.5-flash-lite": google([0.1, 0.4, 0.01]),
};

// The tokens of one request to a model.
export type Usage = {
  model: string;
  // When, as an ISO date.
  at: string;
  // Without what was read from the cache or written to it.
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWriteLong: number;
  // The fast mode of Claude Code, or any tier of Codex that is not the standard one.
  fast?: boolean;
};

// Claude Code adds the day of a version, or the size of the context, to some names.
export const nameOf = (model: string) =>
  model.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");

// Whether the model has a price for the usual speed.
export const hasPrice = (model: string) => Object.hasOwn(prices, nameOf(model));

// In dollars. Undefined when a part of it has no known price.
export function amountOf(
  usage: Usage,
  known: Record<string, Price[]> = prices,
): number | undefined {
  const name = nameOf(usage.model);
  const all = Object.hasOwn(known, name) ? known[name] : [];
  const price =
    all.findLast((p) => p.from <= usage.at.slice(0, 10)) ?? all.at(0);
  if (!price) return;
  const { input, output, cacheRead, cacheWrite, cacheWriteLong } = usage;
  const prompt = input + cacheRead + cacheWrite + cacheWriteLong;
  const rate = price.above && prompt > price.above.tokens ? price.above : price;
  const times = usage.fast ? price.fast : 1;
  if (
    !times ||
    (cacheWrite && rate.cacheWrite === undefined) ||
    (cacheWriteLong && rate.cacheWriteLong === undefined)
  )
    return;
  return (
    (times *
      (input * rate.input +
        output * rate.output +
        cacheRead * rate.cacheRead +
        cacheWrite * (rate.cacheWrite ?? 0) +
        cacheWriteLong * (rate.cacheWriteLong ?? 0))) /
    1_000_000
  );
}
