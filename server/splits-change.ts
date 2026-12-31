// What each click makes of the parts of a split. Nothing waits here.
import {
  goalLimit,
  partLimits,
  type Part,
  type Split,
  type SplitRequest,
  type SplitState,
} from "../shared/schema/splits.ts";
import { kept, problemsOf } from "../shared/splits.ts";
import { Refusal } from "./refusal.ts";
import { type Team } from "./roadmaps-prepare.ts";
import { now, type SplitPreparing } from "./splits-prepare.ts";

export const changed = "This split changed. Refresh the page.";

type Of<Type extends SplitRequest["type"]> = Extract<
  SplitRequest,
  { type: Type }
>;

// The clicks that change the parts, or what the owner says about them.
export type Changing = Exclude<
  SplitRequest,
  { type: "leave" | "retry" | "start" | "stop" }
>;

const refusal = (reason: string, status = 409): never => {
  throw new Refusal(status, reason);
};

export function createSplitChanges(
  { isFree, saveParts, whyNoDesign }: SplitPreparing,
  toSplitting: (split: Split) => Split,
) {
  // A part that the owner can still change, with its place.
  function freePart({ parts, state }: Split, key: string) {
    const at = parts.findIndex((p) => p.key === key);
    if (at < 0 || !["proposed", "running"].includes(state.kind))
      return refusal(changed);
    if (!isFree(parts[at]))
      return refusal("This sub task already started, so its text stays.");
    return { at, part: parts[at] };
  }

  // The next one in this direction that somebody does.
  function neighbour({ parts }: Split, at: number, by: 1 | -1) {
    for (let i = at + by; parts[i]; i += by)
      if (parts[i].state.kind !== "left") return i;
  }

  const withParts = (split: Split, parts: Part[], team: Team) =>
    saveParts({ ...split, parts }, team, split.parts);

  const mustStayTwo = (parts: Part[]) => {
    if (kept(parts).length <= partLimits.least)
      refusal(
        `A split has at least ${partLimits.least} sub tasks. Choose “Do not split” to start the whole task.`,
      );
  };

  function edit(split: Split, request: Of<"edit">, team: Team) {
    const { criteria, design, goal, key, notIncluded, title } = request;
    const { at } = freePart(split, key);
    const known = split.criteria.map((c) => c.n);
    if (criteria.some((c) => c.covers.some((n) => !known.includes(n))))
      refusal("One of these criteria is not in the task.", 400);
    const why = design && whyNoDesign(split, team);
    if (why) refusal(why);
    return withParts(
      split,
      split.parts.with(at, {
        ...{ ...split.parts[at], title, goal, criteria, notIncluded },
        design: design || undefined,
      }),
      team,
    );
  }

  function merge(split: Split, { key }: Of<"merge">, team: Team) {
    const { at, part } = freePart(split, key);
    const next = neighbour(split, at, 1);
    if (next === undefined) return refusal(changed);
    const { part: other } = freePart(split, split.parts[next].key);
    mustStayTwo(split.parts);
    const joined = {
      title: `${part.title} + ${other.title}`,
      goal: `${part.goal}\n${other.goal}`,
      criteria: [...part.criteria, ...other.criteria],
      notIncluded: [...new Set([...part.notIncluded, ...other.notIncluded])],
    };
    const excess = joined.goal.length - goalLimit;
    if (excess > 0)
      refusal(
        `Together, the goals of these two are ${excess} characters too long. Shorten one first.`,
        400,
      );
    if (joined.title.length > 200)
      refusal(
        `Together, the titles of these two are ${joined.title.length - 200} characters too long. Shorten one first.`,
        400,
      );
    if (joined.criteria.length > 12 || joined.notIncluded.length > 5)
      refusal(
        "Together, these two have more than 12 criteria, or more than 5 points that are not included. Take some out first.",
        400,
      );
    return withParts(
      split,
      split.parts
        .with(at, {
          ...{ ...part, ...joined, alongside: undefined },
          design: part.design || other.design,
        })
        .toSpliced(next, 1),
      team,
    );
  }

  function move(split: Split, { key, to }: Of<"move">, team: Team) {
    const { at, part } = freePart(split, key);
    const other = neighbour(split, at, to === "up" ? -1 : 1);
    if (other === undefined) return refusal(changed);
    freePart(split, split.parts[other].key);
    return withParts(
      split,
      split.parts.with(at, split.parts[other]).with(other, part),
      team,
    );
  }

  function approve(split: Split, team: Team, version: number) {
    const { parts } = split;
    if (split.state.kind !== "proposed" || !parts.length)
      return refusal(changed);
    // The owner saw the criteria that nobody does.
    const [problem] = problemsOf(split, split, { forgotten: false });
    if (problem) return refusal(problem);
    for (const part of parts) {
      const why = part.design && whyNoDesign(split, team);
      if (why) return refusal(`“${part.title}”: ${why}`);
    }
    const at = now();
    return saveParts(
      {
        ...{ ...split, movedAt: at },
        parts: parts.map((part) => ({ ...part, since: at })),
        state: { kind: "running", at, approved: version },
      },
      team,
    );
  }

  // What each click makes of the split, from the split as it is now.
  function next(split: Split, request: Changing, team: Team): Split {
    const { kind } = split.state;
    const only = (...kinds: SplitState["kind"][]) => {
      if (!kinds.includes(kind)) refusal(changed);
    };
    switch (request.type) {
      case "answer": {
        only("questions");
        const { answers } = request;
        if (answers.length !== split.found!.questions.length)
          refusal("Answer each question.", 400);
        return toSplitting({ ...split, found: { ...split.found!, answers } });
      }
      case "goal":
        only("proposed");
        if (!split.parts.length) refusal(changed);
        return withParts({ ...split, goal: request.goal }, split.parts, team);
      case "edit":
        return edit(split, request, team);
      case "merge":
        return merge(split, request, team);
      case "remove": {
        only("proposed");
        const { at } = freePart(split, request.key);
        mustStayTwo(split.parts);
        return withParts(split, split.parts.toSpliced(at, 1), team);
      }
      case "move":
        return move(split, request, team);
      case "again":
        only("proposed");
        return toSplitting({ ...split, again: request.text });
      case "approve":
        return approve(split, team, request.version);
      case "whole": {
        only("failed", "proposed", "questions");
        const at = now();
        return {
          ...{ ...split, movedAt: at, state: { kind: "whole", at } },
          build: { ...split.build, state: { kind: "waiting" }, since: at },
        };
      }
      case "goOn":
        if (!split.changed || split.changed !== request.digest)
          refusal(changed);
        return {
          ...{ ...split, digest: request.digest, changed: undefined },
          movedAt: now(),
        };
    }
  }

  return { next, withParts };
}
