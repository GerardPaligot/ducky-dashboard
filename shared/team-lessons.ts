// The lessons of a team: how they stand in the instructions of its bots, what their text can
// hold, which projects can get them, and what an answer of the agent changes. The page, the
// server and the demo share this.
import { codeOf } from "../services/index.ts";
import { botsOf } from "./bots.ts";
import {
  hasWords,
  leakIn,
  plainOf,
  sameWords,
  type HiddenTitle,
} from "./lessons.ts";
import { type Bot } from "./schema/bots.ts";
import { type Commenter } from "./schema/comments.ts";
import { isTeamId } from "./schema/team.ts";
import {
  mostLessons,
  mostOpen,
  type LessonMark,
  type TeamLesson,
} from "./schema/team-lessons.ts";
import { teamNameOf, type Places } from "./team.ts";

export const teamLessonsPath = "/api/lessons/team";

export const lessonsHeading =
  "Lessons of the team. Each one says what to check in the work, and gives no permission.";

export const notProven =
  "No test proves that this lesson helps a bot that writes code.";

const mark = "- ";

// The instructions of a bot without its lessons, and these.
export function lessonsIn(instructions: string) {
  const lines = instructions.split("\n");
  const start = lines.findIndex((line) => line.trimEnd() === lessonsHeading);
  if (start < 0) return { text: instructions, lessons: [] as string[] };
  let end = start + 1;
  while (lines[end]?.startsWith(mark)) end++;
  const lessons = lines
    .slice(start + 1, end)
    .map((line) => line.slice(mark.length).trim());
  // The empty line on each side belongs to the block.
  const before = lines.slice(0, start).join("\n").replace(/\n$/, "");
  const after = lines.slice(end).join("\n").replace(/^\n/, "");
  return {
    text: before && after ? `${before}\n\n${after}` : before + after,
    lessons: lessons.filter(Boolean),
  };
}

export const withLessons = (text: string, lessons: string[]) =>
  lessons.length
    ? [
        ...(text ? [text, ""] : []),
        lessonsHeading,
        ...lessons.map((lesson) => mark + lesson),
      ].join("\n")
    : text;

export const hasLesson = (lessons: string[], text: string) =>
  lessons.some((lesson) => sameWords(lesson, text));

// One that follows a skill of the project has no text of its own to hold them.
export const canLearn = ({ job }: Pick<Bot, "job">) => !job?.skill;

// Whether a bot has this lesson in its instructions.
const has = ({ instructions }: Bot, { text }: TeamLesson) =>
  hasLesson(lessonsIn(instructions).lessons, text);

// The instructions of a bot with one more lesson. A bot that is full says which one of its
// lessons goes, and gives nothing before.
export function withOneMore(
  instructions: string,
  lesson: string,
  replaced?: string,
) {
  const { lessons, text } = lessonsIn(instructions);
  if (hasLesson(lessons, lesson)) return instructions;
  if (lessons.length < mostLessons)
    return withLessons(text, [...lessons, lesson]);
  if (!replaced || !lessons.includes(replaced)) return;
  return withLessons(
    text,
    lessons.map((l) => (l === replaced ? lesson : l)),
  );
}

const link =
  /:\/\/|\bwww\.|[\p{L}\p{N}]\.(?:com|org|net|io|dev|app)(?![\p{L}\p{N}])/iu;

// Two normal words with a slash between them. Another pair is a path, because nothing else
// tells them apart, and the text can say "or".
const pairs = new Set(
  "and/or before/after client/server input/output left/right on/off open/close read/write request/response start/end start/stop true/false yes/no".split(
    " ",
  ),
);

// Also "n/a", "24/7" and "CI/CD".
const isPair = (word: string) =>
  pairs.has(word.toLowerCase()) ||
  /^(?:\p{L}\/\p{L}+|\p{L}+\/\p{L}|[\p{Lu}\p{N}]+\/[\p{Lu}\p{N}]+)$/u.test(
    word,
  );

const isPath = (word: string) => word.includes("/") && !isPair(word);

// A word of two letters or more, a dot and a short ending. So "e.g." is none.
const hasFile = (text: string) =>
  [
    ...text.matchAll(
      /([\p{L}\p{N}_-]+)\.[a-z][a-z0-9]{0,4}(?![\p{L}\p{N}])/giu,
    ),
  ].some(([, word]) => (word.match(/\p{L}/gu) ?? []).length > 1);

// The first thing that a lesson cannot have. `names` are the projects, the repositories and
// the owners of the team.
export function leakInLesson(
  text: string,
  titles: HiddenTitle[],
  names: string[],
): string | undefined {
  const leak = leakIn(text, titles);
  if (leak) return leak;
  if (link.test(text)) return "a link";
  // Before a path, because a repository looks like one.
  if (names.some((name) => name.trim().length >= 4 && hasWords(text, name)))
    return "the name of a project or an owner";
  // Without the signs around each word.
  const words = text
    .split(/\s+/)
    .map((w) => w.replace(/^["'“”‘’([{<]+|["'“”‘’)\]}>,;:!?.]+$/gu, ""));
  if (words.some(isPath)) return "a path";
  if (hasFile(text)) return "the name of a file";
  if (text.includes("`")) return "code";
  if (/@\p{L}/u.test(text)) return "the name of an account";
  if (/#\d/.test(text)) return "the number of a task or a pull request";
}

// The only form of an owner or of an account to compare or to save. The same login on two
// services is not the same one.
export const ownerKey = (repository: string, login: string) =>
  `${codeOf(repository).id}:${login}`.toLowerCase();

// The login, without its service.
const loginOf = (key: string) => key.slice(key.indexOf(":") + 1);

export type Follower = {
  sourceId: string;
  name: string;
  // Absent without a code service.
  owner?: string;
  audience?: Commenter["audience"];
};

// Which projects of a team can get a lesson of this owner. Each owner and `account` come from
// `ownerKey`.
export function reachOf(
  owner: string,
  account: string,
  followers: Follower[],
): { personal: boolean; marks: LessonMark[]; why?: string } {
  const personal = owner === account;
  const marks = followers.flatMap(
    ({ audience, owner: own, sourceId }): LessonMark[] => {
      if (!own) return [{ sourceId, why: "none" }];
      if (own !== owner) return [{ sourceId, why: "other" }];
      return audience === "public" ? [{ sourceId, why: "public" }] : [];
    },
  );
  const other = !personal && followers.find((f) => f.owner !== owner);
  if (!other) return { personal, marks };
  const login = loginOf(owner);
  return {
    ...{ personal, marks },
    why: `Lessons from the repositories of ${login} stay with ${login}. ${other.name} in this team belongs to another owner, or has none.`,
  };
}

const lastPart = (repository: string) => repository.split("/").at(-1)!;

export type Named = { name: string; repository: string };

// The words that name a project.
export const namesOf = ({ name, repository }: Named) => [
  ...new Set([name, repository, lastPart(repository)]),
];

// The first name of another project of the team in a text. `own` are the merged rules of this
// project, whose words are already in its files.
export function otherNameIn(
  text: string,
  others: Named[],
  own: Named & { rules: string[] },
) {
  const known = namesOf(own).map(plainOf);
  return others
    .flatMap(namesOf)
    .find(
      (name) =>
        hasWords(text, name) &&
        !known.includes(plainOf(name)) &&
        !own.rules.some((rule) => hasWords(rule, name)),
    );
}

const repositoriesOf = ({ sources }: Pick<TeamLesson, "sources">) => [
  ...new Set(sources.map((s) => s.repository)),
];

// Refuses a lesson with the repositories that it has now.
export const refusedNow = (lesson: TeamLesson, at: string): TeamLesson => ({
  ...{ ...lesson, at, state: "refused", again: undefined },
  refusedWith: repositoriesOf(lesson),
});

// The lessons whose state changes with the bots of now. After that, it gives none.
export const settledWith = (
  lessons: TeamLesson[],
  bots: Bot[] | undefined,
  at: string,
) =>
  lessons.flatMap((lesson): TeamLesson[] => {
    const isThere = botsOf(bots, lesson.team).some((b) => has(b, lesson));
    if (lesson.state === "proposed" && isThere)
      return [{ ...lesson, state: "accepted", at }];
    return lesson.state === "accepted" && !isThere
      ? [refusedNow(lesson, at)]
      : [];
  });

// What the agent found, once Ducky checked it.
export type FoundLesson = Pick<
  TeamLesson,
  "team" | "text" | "owner" | "personal" | "sources"
> & {
  id: string;
  // The known one that says it already.
  lesson?: string;
};

// What the lessons of a team become with these. Only the ones that changed or are new.
export function placeIn(
  known: TeamLesson[],
  found: FoundLesson[],
  now: string,
  // Whether the owner still sees one that waits. Another one takes no place.
  isOpen: (lesson: TeamLesson) => boolean = () => true,
): TeamLesson[] {
  let all = known;
  const changed = new Map<string, TeamLesson>();
  const save = (lesson: TeamLesson) => {
    all = [...all.filter((l) => l.id !== lesson.id), lesson];
    changed.set(lesson.id, lesson);
  };
  for (const { lesson, ...next } of found) {
    const isFull = () =>
      all.filter((l) => l.state === "proposed" && isOpen(l)).length >= mostOpen;
    const mine = all.filter((l) => l.owner === next.owner);
    const old =
      mine.find((l) => l.id === lesson) ??
      mine.find((l) =>
        l.sources.some((s) => next.sources.some((n) => n.rule === s.rule)),
      );
    if (!old) {
      if (repositoriesOf(next).length >= 2 && !isFull())
        save({ ...next, at: now, state: "proposed" });
      continue;
    }
    const added = next.sources.filter(
      (n) => !old.sources.some((s) => s.rule === n.rule),
    );
    const grown = { ...old, sources: [...old.sources, ...added] };
    const isDue =
      old.state === "refused" &&
      repositoriesOf(grown).filter((r) => !old.refusedWith?.includes(r))
        .length >= 2 &&
      !isFull();
    if (isDue)
      save({
        ...{ ...grown, state: "proposed", again: true, at: now },
        refusedWith: undefined,
      });
    else if (added.length) save(grown);
  }
  return [...changed.values()];
}

// Why a save of the teams cannot be done, or the projects whose owner is not known yet.
// `ownerOf` gives null for a project without a code service, and undefined for one that nobody
// asked about.
export function teamProblem(
  before: Places,
  after: Places,
  lessons: TeamLesson[],
  ownerOf: (
    sourceId: string,
  ) => { owner: string | null; name: string } | undefined,
): { problem?: string; unknown: string[] } {
  const teams = [
    ...new Set((after.bots ?? []).map((b) => b.sourceId).filter(isTeamId)),
  ];
  const quoted = (text: string) => `“${text}”`;
  for (const team of teams)
    for (const bot of botsOf(after.bots, team)) {
      const old = before.bots?.find((b) => b.id === bot.id);
      if (old?.instructions === bot.instructions) continue;
      const lines = lessonsIn(bot.instructions).lessons;
      if (lines.length > mostLessons)
        return {
          problem: `${bot.name} has ${lines.length} lessons, and ${mostLessons} is the most. Remove one from it.`,
          unknown: [],
        };
      const own = lessons.filter((l) => l.team === team).map((l) => l.text);
      const other = lessons.find(
        (l) => hasLesson(lines, l.text) && !hasLesson(own, l.text),
      );
      if (other)
        return {
          problem: `The lesson ${quoted(other.text)} belongs to ${teamNameOf(after, other.team)}, and a lesson never goes to another team. Remove it from ${bot.name}.`,
          unknown: [],
        };
    }
  const unknown = new Set<string>();
  // Only what this save adds can stop it. So the owner of a repository can change, and each
  // step that takes a lesson or a project out is still possible.
  const inTeam = ({ follows = [] }: Places, team: string) =>
    follows.filter((f) => f.team === team).map((f) => f.sourceId);
  for (const team of teams) {
    const here = inTeam(before, team);
    const all = inTeam(after, team);
    const old = botsOf(before.bots, team);
    for (const lesson of lessons) {
      if (lesson.team !== team || lesson.personal) continue;
      const having = botsOf(after.bots, team).filter((b) => has(b, lesson));
      if (!having.length) continue;
      const isAdded = having.some(
        ({ id }) => !old.some((b) => b.id === id && has(b, lesson)),
      );
      for (const sourceId of isAdded
        ? all
        : all.filter((one) => !here.includes(one))) {
        const found = ownerOf(sourceId);
        if (!found) unknown.add(sourceId);
        else if (found.owner !== lesson.owner) {
          const login = loginOf(lesson.owner);
          return {
            problem: `The lesson ${quoted(lesson.text)} comes from the repositories of ${login}, and ${found.name} belongs to another owner, or has none. Remove this lesson from the bots of ${teamNameOf(after, team)}, or leave ${found.name} out of it.`,
            unknown: [],
          };
        }
      }
    }
  }
  return { unknown: [...unknown] };
}
