// When a reviewer of a workflow is needed. The page, the server and the demo share this,
// so the number that the form shows is what the workflow then does.
import { matchesPath } from "./final.ts";
import { type ProfileId } from "./schema/profiles.ts";
import {
  type ChangedFile,
  type MergedChanges,
  type ReviewRule,
  type Rule,
} from "./schema/rules.ts";

const documentation = ["docs/", "*.md", "*.mdx", "*.rst", "*.adoc"];

const isDocumentation = (path: string) =>
  documentation.some((pattern) => matchesPath(pattern, path));

export const exceptDocumentation = documentation.map(
  (pattern) => "!" + pattern,
);

// Which of these reviewers always reviews, so that no work goes without a review.
export const alwaysReviews = (uses: (ProfileId | undefined)[]) =>
  Math.max(0, uses.indexOf("reviewer"));

export const alwaysNote = (name: string) =>
  `${name} always reviews, so that no work goes without a review.`;

// The order of the lines changes nothing.
export function isInList(list: string[], path: string) {
  const without = list.filter((line) => line.startsWith("!"));
  const added = list.filter((line) => !line.startsWith("!"));
  return (
    (!added.length || added.some((line) => matchesPath(line, path))) &&
    !without.some((line) => matchesPath(line.slice(1), path))
  );
}

// Why a change does not need this reviewer. Undefined when it does.
export function whySkipped(
  { files: list, lines: least }: Rule,
  files: ChangedFile[],
): string | undefined {
  const paths = files.flatMap((f) => [f.path, f.previous ?? []].flat());
  if (list && !paths.some((path) => isInList(list, path)))
    return paths.length && paths.every(isDocumentation)
      ? "only documentation changed"
      : "no changed file is in its list";
  const lines = files.reduce((sum, file) => sum + file.lines, 0);
  if (least && lines < least)
    return `only ${lines} ${lines === 1 ? "line" : "lines"} changed, and it starts at ${least}`;
}

const isExceptDocumentation = (list: string[]) =>
  [...list].sort().join("\n") === [...exceptDocumentation].sort().join("\n");

// Follows "only when".
export const conditionOf = ({ files, lines }: Rule) =>
  [
    ...(files
      ? [
          isExceptDocumentation(files)
            ? "more than documentation changed"
            : "a changed file is in its list",
        ]
      : []),
    ...(lines
      ? [`at least ${lines} ${lines === 1 ? "line" : "lines"} changed`]
      : []),
  ].join(" and ");

// When a reviewer reviews that does not always do it. `byLead` when the Chief of Staff decides.
export const reviewsWhen = (
  name: string,
  { byLead, rule }: { byLead?: boolean; rule?: Rule },
) =>
  [
    ...(rule ? [`${name} reviews only when ${conditionOf(rule)}.`] : []),
    ...(byLead
      ? [`${name} reviews only if the Chief of Staff says that it is needed.`]
      : []),
  ].join(" ");

// The same in a few words, for a control that shows it.
export const ruleState = (rule?: Rule) =>
  rule
    ? [
        ...(rule.files
          ? [
              isExceptDocumentation(rule.files)
                ? "Not for documentation"
                : "Files in its list",
            ]
          : []),
        ...(rule.lines
          ? [`${rule.lines} ${rule.lines === 1 ? "line" : "lines"} or more`]
          : []),
      ].join(", ")
    : "Always";

export const ruleOf = (
  rules: ReviewRule[] = [],
  sourceId: string,
  botId: string | undefined,
) => rules.find((r) => r.sourceId === sourceId && r.botId === botId);

// The rules that a task takes from its project when it starts, by the request ID of each
// reviewer. `always` are the bots that the owner wants in any case.
export function rulesOf(
  reviewers: { requestId: string; profile: ProfileId; bot?: { id: string } }[],
  rules: ReviewRule[],
  sourceId: string,
  always: string[] = [],
): Record<string, Rule> | undefined {
  const first = alwaysReviews(reviewers.map((r) => r.profile));
  const found = reviewers.flatMap(({ bot, requestId }, i) => {
    const rule = ruleOf(rules, sourceId, bot?.id);
    if (!rule || i === first || always.includes(rule.botId)) return [];
    const { files, lines } = rule;
    return [[requestId, { files, lines }] as const];
  });
  return found.length ? Object.fromEntries(found) : undefined;
}

// How many of these pull requests a reviewer with this rule would not have read.
export const skippedOf = (rule: Rule, { pulls }: MergedChanges) =>
  pulls.filter((p) => !p.partial && whySkipped(rule, p.files)).length;

// Some files of the project that are in a list, and some that are not. The latest pull
// request knows best if a file is still there.
export function examplesOf(list: string[], { pulls }: MergedChanges, most = 3) {
  const there = new Map<string, boolean>();
  for (const { path, previous, status } of pulls.flatMap((p) => p.files)) {
    if (!there.has(path)) there.set(path, status !== "removed");
    if (previous && !there.has(previous)) there.set(previous, false);
  }
  const paths = [...there].flatMap(([path, is]) => (is ? path : []));
  const matches = paths.filter((path) => isInList(list, path));
  return {
    matches: matches.slice(0, most),
    others: paths.filter((path) => !matches.includes(path)).slice(0, most),
  };
}
