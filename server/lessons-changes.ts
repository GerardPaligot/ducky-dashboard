// What the agent that learns says about the rules that Ducky follows, and the changes of
// these rules that it proposes. Ducky checks both, and adds what it knows itself.
import { enoughToTell, isAsBefore, seenIn } from "../shared/learned-rules.ts";
import {
  type HiddenTitle,
  leakIn,
  merged,
  neededFor,
  plainOf,
} from "../shared/lessons.ts";
import {
  mostRules,
  type FollowedRule,
  type LessonAnswer,
  type LessonComment,
  type LessonRule,
  type RefusedRule,
} from "../shared/schema/lessons.ts";
import { type RuleToday, type Subject } from "../shared/schema/rule-parts.ts";
import {
  type Counted,
  type findIn,
  type Followed,
  type LearnedRules,
} from "./lessons-rules.ts";
import { now } from "./proposals.ts";
import { type RuleChange } from "./storage/lessons.ts";

type Note = (at: string, problem: string) => void;

type CommentId = LessonComment["id"];

type AnsweredRule = LessonAnswer["rules"][number];

type Place = Required<FollowedRule>["place"];

// A quote with fewer words could be anywhere.
const fewestWords = 3;

const askAgain =
  "If `followedRules` did not have it, ask Ducky for the rules again.";

// What the agent reads about each rule. `waits` are those whose accepted change waits.
export const describeRules = (
  rows: ReturnType<LearnedRules["all"]>,
  waits: Set<string>,
) =>
  rows
    .filter((r) => !r.end)
    .map(({ before, id, place, rule, since, state, subjects }) => ({
      ...{ id, text: rule.text, how: rule.how, file: place?.file ?? rule.file },
      needsSubject: !subjects.length || undefined,
      state,
      since: seenIn(since),
      before: seenIn(before),
      changeWaits: waits.has(id) || undefined,
      cameBack: since.comments,
    }));

// One followed rule with what the agent said about it.
export type Said = Followed & {
  said: {
    place?: Place;
    subject?: Subject;
    comments: LessonComment[];
    unsure: CommentId[];
  };
};

// Checks what the agent says about each rule. `rows` are all the merged ones of the project,
// and `cite` gives a comment that Ducky knows and that was fixed.
export async function readFollowed(
  answers: FollowedRule[],
  rows: Followed[],
  cite: (at: string, ids?: CommentId[]) => LessonComment[],
  find: () => ReturnType<typeof findIn>,
  titles: HiddenTitle[],
  add: Note,
): Promise<Said[]> {
  const live = rows.filter((r) => !r.end);
  const places = new Map<string, number>();
  answers.forEach(({ rule }, i) => {
    const at = `followed.${i}.rule`;
    if (places.has(rule)) add(at, "This rule has two entries.");
    // One that ended since the agent asked changes nothing.
    else if (!rows.some((r) => r.id === rule))
      add(at, "Ducky does not follow this rule.");
    places.set(rule, i);
  });
  for (const { id } of live)
    if (!places.has(id))
      add("followed", `The rule ${id} has no entry. ${askAgain}`);
  // Nothing to look for in the project.
  if (!live.length) return [];
  const has = await find();
  const seen = new Set<CommentId>();
  const once = (at: string, ids: CommentId[] = []) => {
    const own = [...new Set(ids)];
    for (const id of own)
      if (seen.has(id)) add(at, `The comment ${id} is there twice.`);
      else seen.add(id);
    return cite(at, own);
  };
  const said: Said[] = [];
  for (const row of live) {
    const i = places.get(row.id);
    if (i === undefined) continue;
    const at = "followed." + i;
    const { comments, gone, place, subject, unsure } = answers[i];
    if (gone) {
      // The last quote, and the accepted text where nobody changed it.
      const known = [
        ...(row.place ? [row.place] : []),
        { file: row.rule.file, text: row.rule.text },
      ];
      for (const { file, text } of known)
        if ((await has(file, text)) === "there") {
          add(
            at + ".gone",
            `The rule is still in ${file}. Quote it in \`place\`.`,
          );
          break;
        }
    }
    if (place) {
      for (const [field, words] of Object.entries(place)) {
        const leak = leakIn(words, titles);
        if (leak)
          add(`${at}.place.${field}`, `It has ${leak}. Quote other words.`);
      }
      if (plainOf(place.text).split(" ").length < fewestWords)
        add(at + ".place.text", `Quote at least ${fewestWords} words.`);
      else if ((await has(place.file, place.text)) === "absent")
        add(
          at + ".place",
          "These words are not in this file of the default branch. Copy them as they are there.",
        );
      if (!row.subjects.length && !subject)
        add(at + ".subject", "Ducky does not know the subject. Give one.");
    }
    said.push({
      ...row,
      said: {
        ...{ place, subject, comments: once(at + ".comments", comments) },
        unsure: once(at + ".unsure", unsure).map((c) => c.id),
      },
    });
  }
  return said;
}

// What the answer changes in the rules that Ducky follows.
export const toSave = (said: Said[], counted: Counted[]): RuleChange[] =>
  said.map(({ id, said: { place } }) => {
    const at = now();
    if (!place) return { id, end: { at, why: "gone" } };
    const { before, subjects } = counted.find((c) => c.id === id)!;
    return { id, place: { ...place, at }, before, subjects };
  });

type Numbers = Pick<Counted, "before" | "since" | "state">;

const isBack = ({ state }: Pick<Numbers, "state">) => state === "back";

// Whether a removal can be proposed.
const canGo = (rule: Numbers) =>
  isBack(rule) && isAsBefore(rule.since, rule.before);

// Checks the changes of an answer. `counted` are the rules that the project still has, with
// the numbers of this answer.
export function createChanges(
  said: Said[],
  counted: Counted[],
  waits: Set<string>,
  refused: RefusedRule[],
  add: Note,
) {
  const rules = new Map(
    counted.map((row) => {
      const { place } = said.find((s) => s.id === row.id)!.said;
      return [row.id, { ...row, place: place! }];
    }),
  );
  // Whose rule each comment is about. One of a rule that is gone can support a new one.
  const owners = new Map<CommentId, { rule: string; sure: boolean }>(
    said
      .filter((s) => rules.has(s.id))
      .flatMap(({ id, said: { comments, unsure } }) => [
        ...comments.map((c) => [c.id, { rule: id, sure: true }] as const),
        ...unsure.map((c) => [c, { rule: id, sure: false }] as const),
      ]),
  );
  const refusedOf = (id: string) => refused.find((r) => r.rule.changes === id);
  const proposed = new Set<string>();

  // What Ducky knows about the rule of today, and puts in the proposal.
  function fill(rule: LessonRule): LessonRule {
    const old = rules.get(rule.changes ?? "");
    if (!old) return rule;
    const { file, text } = old.place;
    const today: RuleToday = {
      ...{ text: old.rule.text, file, how: old.rule.how, quote: text },
      ...{ since: seenIn(old.since), before: seenIn(old.before) },
    };
    return rule.type === "add"
      ? { ...rule, today, replaces: { file, text } }
      : { ...rule, today, file, text: old.rule.text };
  }

  return {
    fill,
    // All the comments of the rule that a change is about. A refusal counts them, so that
    // only later ones bring it back. One that comes back needs no other proof.
    behind(changes?: string) {
      const old = rules.get(changes ?? "");
      return old && { comments: old.since.comments, isBack: isBack(old) };
    },
    isRefused: (changes?: string) => !!changes && !!refusedOf(changes),
    check(rule: AnsweredRule, at: string) {
      const { changes } = rule;
      const misses = rule.type === "add" ? rule.misses : undefined;
      if (!changes) {
        if (misses) add(at + ".misses", "Only a change of a rule has it.");
        return;
      }
      const old = rules.get(changes);
      const say = (problem: string) => add(at + ".changes", problem);
      if (!old) return say("The project has no followed rule with this ID.");
      if (proposed.has(changes))
        say("An earlier proposal is about this rule already.");
      proposed.add(changes);
      if (waits.has(changes))
        say("The accepted change of this rule waits for its merge. Leave it.");
      if (refusedOf(changes))
        say(
          "The owner refused a change of this rule. Ducky proposes that one again by itself once twice as many comments are about it. Leave this one out.",
        );
      if (rule.type === "remove") {
        if (!isBack(old)) say("This rule does not come back, so it stays.");
        else if (!canGo(old))
          say(
            "The mistake comes less often than before the rule. Propose a stronger way or a clearer text.",
          );
        return;
      }
      if (rule.replaces)
        add(at + ".replaces", "Ducky adds the rule of today. Leave this out.");
      if (old.rule.how === "text" && misses)
        add(at + ".misses", "The rule of today is only a text.");
      if (old.rule.how !== "text" && !misses)
        add(at + ".misses", "Say what the rule of today does not see.");
    },
    // A comment about a rule never gives a second one.
    checkComments(at: string, ids: CommentId[] = [], changes?: string) {
      for (const id of new Set(ids)) {
        const owner = owners.get(id);
        if (owner && !owner.sure)
          add(at, `You are not sure about the comment ${id}. Leave it out.`);
        else if (owner && owner.rule !== changes)
          add(
            at,
            `The comment ${id} is about the rule ${owner.rule}. Change that rule with \`changes\`, or leave the comment out.`,
          );
      }
    },
    // The refusals that a rule of the project still has, with the comments that came back
    // since. The others are over.
    grown: (refusals: RefusedRule[]) =>
      refusals.flatMap((value): RefusedRule[] => {
        const { changes } = value.rule;
        if (!changes) return [value];
        const old = rules.get(changes);
        if (!old) return [];
        const comments = merged(value.comments, old.since.comments);
        return [{ ...value, comments }];
      }),
    isDue({ comments, corrections = [], count, rule }: RefusedRule) {
      const old = rules.get(rule.changes ?? "");
      // The rule can work better since the refusal.
      if (old && rule.type === "remove" && !canGo(old)) return false;
      return (
        !waits.has(rule.changes ?? "") &&
        comments.length + corrections.length >= neededFor({ count })
      );
    },
    // Each rule that comes back needs a proposal, while there is a place. `due` are the
    // refused changes that the owner sees again.
    checkPlaces(due: number, sent: number) {
      const places = mostRules - due;
      if (sent > places)
        add(
          "rules",
          `Ducky proposes ${due} refused change${due === 1 ? "" : "s"} again, so there ${places === 1 ? "is 1 place" : `are ${places} places`} left. Keep the changes, then the most useful rules.`,
        );
      const back = counted.filter(
        (r) => isBack(r) && !waits.has(r.id) && !refusedOf(r.id),
      );
      const missing = back.filter((r) => !proposed.has(r.id));
      if (back.length - missing.length < Math.min(places, back.length))
        for (const { before, id, since } of missing) {
          const [s, b] = [since, before].map(seenIn);
          add(
            "rules",
            `The mistake of the rule ${id} came back in ${s.count} of ${s.of} pull requests, and ${b.count} of ${b.of} before. Propose a change of it with \`changes\`.`,
          );
        }
    },
  };
}

export type Changes = ReturnType<typeof createChanges>;

// What the agent is told with each refusal of its answer.
export const howToFollow = {
  followed: {
    rule: "<id of a followed rule>",
    place: {
      file: "The file that has the rule now.",
      text: `Some words of the rule or of its check, as they are in that file, at least ${fewestWords}.`,
    },
    gone: "Only true, in place of `place`, when the project does not have the rule any more.",
    subject:
      "Only with `needsSubject`: what a review has to look at to see it.",
    comments: ["<id>"],
    unsure: ["<id>"],
  },
  rules: [
    "`followed` has one entry for each rule of `followedRules`. Leave it out when there is none.",
    "`comments` are the fixed ones that this rule should have avoided. Put one in `unsure` when you doubt. Neither can support another rule.",
    `Ducky counts them. A rule that comes back, from ${enoughToTell} pull requests on, needs a proposal with its ID in \`changes\`, unless its change waits or was refused.`,
    "`changes` in an `add` takes the place of that rule, and in a `remove` takes it away. Ducky adds the old rule, its numbers and the comments that came back.",
    "`misses` says what a check, a test, a type or a structure of today does not see. Only a change of one has it, and always.",
  ],
};
