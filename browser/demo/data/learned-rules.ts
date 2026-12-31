import {
  countedStates,
  ruleStateOf,
  seenIn,
} from "../../../shared/learned-rules.ts";
import {
  type RuleCount,
  type ShownRule,
} from "../../../shared/schema/learned-rules.ts";
import { type LessonComment } from "../../../shared/schema/lessons.ts";
import { type RuleToday } from "../../../shared/schema/rule-parts.ts";
import { days } from "./basics.ts";
import { results } from "./results.ts";
import { project } from "./roadmaps.ts";

// The latest first. The last look was four days ago.
const merged = results[project.id].pulls
  .flatMap(({ mergedAt, number, state }) =>
    state === "merged" && mergedAt && mergedAt < days(4)
      ? [{ number, mergedAt }]
      : [],
  )
  .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));

const fixed: LessonComment[] = results[project.id].findings
  .filter((f) => f.fate === "fixed")
  .map((f) => ({ id: Number(f.id), pull: f.pull }));

// Pull requests that are too old for the list of results.
const old = (count: number, of: number): RuleCount => ({
  pulls: Array.from({ length: of }, (_, i) => i + 1),
  comments: Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    pull: i + 1,
  })),
});

type Words = Pick<ShownRule, "text" | "how" | "file" | "before"> & {
  earlier?: ShownRule["earlier"];
};

// `after` is how many pull requests were merged since, and the mistake is in those of
// `returns`.
const rule = (
  after: number,
  returns: (comment: LessonComment, place: number) => boolean,
  words: Words,
  end?: { at: string; why: "gone" },
): ShownRule => {
  const pulls = merged.slice(0, after).map((p) => p.number);
  const comments = fixed.filter((c) => pulls.includes(c.pull)).filter(returns);
  const since = { pulls, comments };
  const { mergedAt, number } = merged[after];
  return {
    ...{ ...words, id: crypto.randomUUID(), mergedAt, pull: number, since },
    state: ruleStateOf({ since, before: words.before, end }),
  };
};

// One comment, in this pull request.
const onlyIn = (place: number) => {
  const id = fixed.find((c) => c.pull === merged[place].number)?.id;
  return (c: LessonComment) => c.id === id;
};

const back = rule(24, (_, i) => i % 5 === 1, {
  text: "Give each date in a test a time zone.",
  ...{ how: "text", file: "AGENTS.md", before: old(7, 26) },
});

// One in each state, in the order of the page.
export const learnedRules: ShownRule[] = [
  back,
  rule(4, onlyIn(1), {
    text: "Read an amount of water only with the function that knows its unit.",
    ...{ how: "structure", file: "src/water/amount.ts", before: old(5, 14) },
    earlier: {
      text: "Say the unit of each amount of water.",
      since: old(5, 14),
    },
  }),
  rule(23, onlyIn(3), {
    text: "Show each error beside the field that it is about.",
    ...{ how: "check", file: "scripts/check-forms.mjs", before: old(9, 50) },
  }),
  rule(15, () => false, {
    text: "Close the database at the end of each test.",
    ...{ how: "test", file: "tests/setup.ts", before: old(0, 0) },
  }),
  rule(
    20,
    onlyIn(6),
    {
      text: "Name each photo after its plant.",
      ...{ how: "text", file: "AGENTS.md", before: old(4, 22) },
    },
    { at: days(4), why: "gone" },
  ),
];

export const followed = [
  {
    projectId: project.id,
    states: countedStates(learnedRules.map((r) => r.state)),
  },
];

const { before, file, how, since, text } = back;

// The one that comes back, as a proposal shows it.
export const returned = {
  ...{ id: back.id, comments: since.comments },
  today: {
    ...{ text, file, how, since: seenIn(since), before: seenIn(before) },
    // Its writer chose other words.
    quote: "Dates in tests: always with a time zone.",
  } satisfies RuleToday,
};
