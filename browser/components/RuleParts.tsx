import { useState } from "react";
import { codeOf } from "../../services/index.ts";
import { howNames, sameWords } from "../../shared/lessons.ts";
import { pullAt } from "../../shared/links.ts";
import {
  type LessonComment,
  type LessonRule,
} from "../../shared/schema/lessons.ts";
import { type RuleToday } from "../../shared/schema/rule-parts.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { PullLink } from "./Results.tsx";

// Why a rule is only a text, and which text goes away because of it.
export const Reasons = ({
  rule: { replaces, why },
}: {
  rule: Pick<Extract<LessonRule, { type: "add" }>, "replaces" | "why">;
}) => (
  <>
    {why && (
      <p>
        <small>Why only a text</small> {why}
      </p>
    )}
    {replaces && (
      <p>
        <small>It takes the place of</small> “{replaces.text}” in{" "}
        <code>{replaces.file}</code>
      </p>
    )}
  </>
);

// In how many pull requests a mistake came back, and how often it came before the rule.
export const cameIn = ({
  before,
  since,
}: Pick<RuleToday, "before" | "since">) =>
  `${since.count} of ${counted(since.of, "pull request")}, ${
    before.of ? `${before.count} of ${before.of}` : "no number from"
  } before`;

// The rule of the project that a proposal changes or removes.
export function ChangedRule({ rule }: { rule: LessonRule }) {
  const { today } = rule;
  if (!today) return null;
  return (
    <>
      <p>
        {rule.type === "add" ? (
          <>
            <small>It takes the place of</small> “{today.text}” (
            {howNames[today.how]}) in <code>{today.file}</code>
          </>
        ) : (
          <>
            <small>Way today</small> {howNames[today.how]}
          </>
        )}
      </p>
      {!sameWords(today.quote, today.text) && (
        <p>
          <small>What changes in the project</small> “{today.quote}” in{" "}
          <code>{today.file}</code>
        </p>
      )}
      <p>
        <small>The mistake came back in</small> {cameIn(today)}
      </p>
      {rule.type === "add" && rule.misses && (
        <p>
          <small>What it does not see today</small> {rule.misses}
        </p>
      )}
    </>
  );
}

const fewLinks = 8;

// The latest first. Ducky does not have their text.
export function CommentLinks({
  comments,
  repository,
}: {
  comments: LessonComment[];
  repository: string;
}) {
  const [all, setAll] = useState(false);
  const sorted = comments.toSorted(
    (a, b) =>
      b.pull - a.pull ||
      String(a.id).localeCompare(String(b.id), "en", { numeric: true }),
  );
  const more = sorted.length - fewLinks;
  return (
    <ul aria-label="Comments">
      {sorted.slice(0, all ? undefined : fewLinks).map(({ id, pull }) => (
        <li key={id}>
          {typeof id === "number" ? (
            <PullLink
              url={codeOf(repository).pull.comment(
                pullAt(repository, pull),
                id,
              )}
              number={pull}
            />
          ) : (
            // It is a finding of a review in Ducky, so the pull request has no comment.
            <span className="muted">#{pull}, in Ducky</span>
          )}
        </li>
      ))}
      {more > 0 && !all && (
        <li>
          <button className="textbtn" onClick={() => setAll(true)}>
            Show {more} more
          </button>
        </li>
      )}
    </ul>
  );
}
