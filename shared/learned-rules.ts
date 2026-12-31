// What the numbers of a rule from the reviews say. They never say why.
import { partsIn } from "./parts.ts";
import { type LearnedRule, type RuleCount } from "./schema/learned-rules.ts";
import { type LessonComment } from "./schema/lessons.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type RuleState, type Subject } from "./schema/rule-parts.ts";

// How many pull requests have to count before a rule can be judged.
export const enoughToTell = 10;

// In how many of them a mistake comes back.
export const backIn = 3;

const subjectOfUse: Partial<Record<ProfileId, Subject>> = {
  reviewer: "code",
  "perf-reviewer": "speed",
  simplifier: "simplicity",
  "docs-reviewer": "documentation",
  tester: "behavior",
  "test-checker": "tests",
  "interface-reviewer": "interface",
  "security-reviewer": "security",
};

// What a review looks at, by its use. `prompt` is the one of its workflow, which names the
// parts of an Architect. Empty for a use that reviews nothing.
export function subjectsOf(use: ProfileId, prompt = ""): Subject[] {
  if (use === "architecture-reviewer") {
    const parts = partsIn(prompt);
    return parts.length ? parts : ["architecture"];
  }
  const own = subjectOfUse[use];
  return own ? [own] : [];
}

// The states in the order of the page, with their names.
export const ruleStates: Record<RuleState, string> = {
  back: "Comes back",
  early: "Too early",
  less: "Seen less",
  never: "Not seen again",
  gone: "No longer in the project",
};

export const stateOrder = Object.keys(ruleStates) as RuleState[];

// Two comments in one pull request are one return.
export const seenIn = ({ comments, pulls }: RuleCount) => ({
  count: new Set(comments.map((c) => c.pull)).size,
  of: pulls.length,
});

// How often the mistake comes now and came then, on one scale without a division.
const rates = (since: RuleCount, before: RuleCount) => {
  const now = seenIn(since);
  const then = seenIn(before);
  return { now: now.count * then.of, then: then.count * now.of };
};

export function ruleStateOf({
  before,
  end,
  since,
}: Pick<LearnedRule, "before" | "end"> & { since: RuleCount }): RuleState {
  if (end) return "gone";
  const { count, of } = seenIn(since);
  if (of < enoughToTell) return "early";
  if (count === 0) return "never";
  const { now, then } = rates(since, before);
  return count >= backIn && (!before.pulls.length || 2 * now > then)
    ? "back"
    : "less";
}

// Whether the rule changed nothing. Only then can it go away without another one.
export function isAsBefore(since: RuleCount, before: RuleCount) {
  const { now, then } = rates(since, before);
  return now >= then;
}

export const countedStates = (states: RuleState[]) =>
  Object.fromEntries(
    stateOrder.map((state) => [
      state,
      states.filter((s) => s === state).length,
    ]),
  ) as Record<RuleState, number>;

const withoutTwins = (comments: LessonComment[]) => [
  ...new Map(comments.map((c) => [c.id, c])).values(),
];

// All the looks at one rule together.
export const together = (counts: RuleCount[]): RuleCount => ({
  pulls: [...new Set(counts.flatMap((c) => c.pulls))],
  comments: withoutTwins(counts.flatMap((c) => c.comments)),
});
