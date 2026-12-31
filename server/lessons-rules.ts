// The rules from the reviews that a merged pull request brought. Ducky finds their merge,
// says which pull requests count for each one, and counts those where its mistake came back.
import { codeName } from "../services/index.ts";
import {
  countedStates,
  ruleStateOf,
  stateOrder,
  subjectsOf,
  together,
} from "../shared/learned-rules.ts";
import { acceptedIn, plainOf } from "../shared/lessons.ts";
import { pausedReason } from "../shared/services.ts";
import {
  type LearnedRule,
  type RuleCount,
  type RuleLook,
  type ShownRule,
} from "../shared/schema/learned-rules.ts";
import {
  type Lesson,
  type LessonComment,
  type LessonRule,
} from "../shared/schema/lessons.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Results } from "../shared/schema/results.ts";
import { type RuleState, type Subject } from "../shared/schema/rule-parts.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { defaultCommit } from "./compass-files.ts";
import { tooLong } from "./git.ts";
import { rootAt, rootOfWork } from "./located.ts";
import { now } from "./proposals.ts";
import { type createWriting } from "./proposals-writing.ts";
import { Refusal } from "./refusal.ts";
import { type createResults } from "./results.ts";
import { type Services } from "./services.ts";
import { inBatches } from "./sources/cache.ts";
import { explain } from "./sources/problems.ts";
import { type PullStart } from "./sources/roles.ts";
import { type RuleChange } from "./storage/lessons.ts";
import { type Stores } from "./storage/index.ts";

const hour = 60 * 60_000;

// How often Ducky looks by itself for the merges of a project, and until when.
const askedEvery = 6 * hour;
const askedWithin = 90 * 24 * hour;

export type AddedRule = Extract<LessonRule, { type: "add" }>;

// A merged rule with its words, and what came back since.
export type Followed = LearnedRule & { rule: AddedRule; since: RuleCount };

// What the reviews of some pull requests looked at.
export type Reviews = ReturnType<typeof reviewsIn>;

export function reviewsIn(
  { findings, steps }: Pick<Results, "findings" | "steps">,
  runOf: (id: string) => Pick<Run, "next"> | undefined,
) {
  const reviews = new Map(
    steps.map((step) => {
      const run = step.runId ? runOf(step.runId) : undefined;
      const own = run?.next.review?.find((r) => r.requestId === step.id);
      // One that the final check asked for only proves a point.
      const subjects = run && !own ? [] : subjectsOf(step.use, own?.prompt);
      return [step.id, { ...step, subjects }];
    }),
  );
  const known = [...reviews.values()].filter((s) => s.findings === "known");
  const written = new Map(findings.map((f) => [f.id, f]));
  return {
    // Whether a review about one of these ended there, and Ducky knows all it wrote.
    covers: (pull: number, subjects: Subject[]) =>
      known.some(
        (s) => s.pull === pull && s.subjects.some((x) => subjects.includes(x)),
      ),
    ofComments: (comments: LessonComment[]): Subject[] => [
      ...new Set(
        comments.flatMap(({ id }) => {
          const { part, stepId = "" } = written.get(String(id)) ?? {};
          const review = reviews.get(stepId);
          if (!review?.subjects.length) return [];
          // One review of the Architect can have several.
          return review.use === "architecture-reviewer"
            ? [part ?? ("architecture" as const)]
            : review.subjects;
        }),
      ),
    ],
  };
}

// The pull requests that led to a rule. `lessons` are those of its project, the oldest first.
export function beforeOf(
  { comments }: Pick<AddedRule, "comments">,
  lesson: string,
  subjects: Subject[],
  lessons: Lesson[],
  reviews: Pick<Reviews, "covers">,
): RuleCount {
  const cited = new Set(comments.map((c) => c.pull));
  const until = lessons.findIndex((l) => l.id === lesson);
  // The next agent reads again what one without an answer did not read.
  const read = lessons
    .slice(0, until + 1)
    .filter((l) => l.read || l.id === lesson);
  const first = read.findIndex((l) => l.pulls.some((p) => cited.has(p.number)));
  // Without a comment, only its own lesson counts.
  const pulls = new Set(
    read
      .slice(first < 0 ? -1 : first)
      .flatMap((l) => l.pulls.map((p) => p.number))
      .filter((pull) => reviews.covers(pull, subjects)),
  );
  return {
    pulls: [...pulls].sort((a, b) => a - b),
    comments: comments.filter((c) => pulls.has(c.pull)),
  };
}

// Whether a text has these words in a row, whatever their signs.
export const hasWords = (text: string, words: string) =>
  !!plainOf(words) && ` ${plainOf(text)} `.includes(` ${plainOf(words)} `);

// Says if a file of the default branch has some words. "long" is one that is there, and that
// Ducky does not read. It rejects when Git does not answer.
export async function findIn({ git }: Pick<Services, "git">, root: string) {
  const commit = await defaultCommit({ git }, root);
  if (!commit) throw Error("Git does not know the default branch");
  const texts = new Map<string, Promise<string | undefined>>();
  return async (file: string, words: string) => {
    const text = texts.get(file) ?? git.textAt(root, commit, file);
    texts.set(file, text);
    try {
      return hasWords((await text) ?? "", words) ? "there" : "absent";
    } catch (error) {
      if ((error as Error).message === tooLong) return "long";
      throw error;
    }
  };
}

const launchOf = ({ state }: Lesson) =>
  state.kind === "applied" || state.kind === "closed"
    ? state.launch
    : undefined;

export function createLearnedRules(
  {
    services,
    stores: { lessons, projects, workflows },
  }: {
    services: Pick<Services, "git" | "limits" | "readStarts">;
    stores: Pick<Stores, "lessons" | "projects" | "workflows">;
  },
  resultEngine: Pick<ReturnType<typeof createResults>, "show">,
  pullWith: ReturnType<typeof createWriting>["pullWith"],
) {
  // When Ducky last looked for the merges of each project by itself.
  const asked = new Map<string, number>();
  // Each refresh of the page needs these, and they change only with a look or a merge.
  const counts = new Map<
    string,
    { version: number; states?: Record<RuleState, number> }
  >();

  const reviewsOf = async (project: DuckyProject, all: Lesson[]) =>
    reviewsIn(
      await resultEngine.show(project, {
        pulls: all.flatMap((l) => l.pulls.map((p) => p.number)),
      }),
      (id) => workflows.run(id),
    );

  const readStarts = ({ repository }: DuckyProject, numbers: number[]) =>
    services.readStarts(repository, numbers).catch((error: unknown) => {
      throw new Refusal(
        502,
        "Ducky could not read where the merged work began. Ask again in a minute. " +
          explain(codeName(repository), error),
      );
    });

  // The merged rules of a project, the oldest first, also those that ended.
  function all(projectId: string): Followed[] {
    const words = new Map(
      lessons.of(projectId).flatMap((l) => l.rules.map((r) => [r.id, r])),
    );
    const looks = Map.groupBy(lessons.looksOf(projectId), (l) => l.rule);
    return lessons.learnedOf(projectId).flatMap((row) => {
      const rule = words.get(row.id);
      const since = together(looks.get(row.id) ?? []);
      return rule?.type === "add" ? [{ ...row, rule, since }] : [];
    });
  }

  // The lessons whose pull request can still bring or end a rule, the oldest first.
  function unrecorded(projectId: string) {
    const rows = new Map(lessons.learnedOf(projectId).map((r) => [r.id, r]));
    return lessons
      .of(projectId)
      .reverse()
      .filter(
        (l) =>
          launchOf(l) &&
          acceptedIn(l).some((rule) => {
            if (rule.type === "add") return !rows.has(rule.id);
            const old = rule.changes && rows.get(rule.changes);
            return old && !old.end;
          }),
      );
  }

  // Finds the merges that Ducky does not know yet. It gives the rules whose accepted change
  // waits for its merge.
  async function follow(
    project: DuckyProject,
    found = unrecorded(project.id),
  ): Promise<Set<string>> {
    const pending = new Set<string>();
    const known = lessons.of(project.id).reverse();
    for (const lesson of found) {
      const pull = await pullWith(launchOf(lesson)!, project, "paced");
      if (!pull) continue;
      const accepted = acceptedIn(lesson);
      const starts: PullStart[] =
        pull.state === "MERGED" ? await readStarts(project, [pull.number]) : [];
      const { commit, mergedAt } =
        starts.find((s) => s.number === pull.number) ?? {};
      if (!commit || !mergedAt) {
        for (const { changes } of accepted) if (changes) pending.add(changes);
        continue;
      }
      const reviews = await reviewsOf(project, known);
      lessons.learn(
        accepted.flatMap((rule): LearnedRule[] => {
          if (rule.type === "remove") return [];
          const { changes, comments, id } = rule;
          const subjects = reviews.ofComments(comments);
          return [
            {
              ...{ id, projectId: project.id, lesson: lesson.id, changes },
              ...{ pull: pull.number, commit, mergedAt, subjects },
              before: beforeOf(rule, lesson.id, subjects, known, reviews),
            },
          ];
        }),
        accepted.flatMap(({ changes, type }): RuleChange[] => {
          const why = type === "add" ? "changed" : "removed";
          const end = { at: mergedAt, why, pull: pull.number } as const;
          return changes ? [{ id: changes, end }] : [];
        }),
      );
    }
    return pending;
  }

  const numbered = (rows: Followed[]) =>
    rows.map((row) => ({ ...row, state: ruleStateOf(row) }));

  return {
    follow,
    // Those that Ducky follows, also with the ones that ended.
    all: (projectId: string) => numbered(all(projectId)),
    // What the pull requests of a lesson add to each rule. `subject` and `comments` are what
    // the agent said about it.
    async count(
      project: DuckyProject,
      value: Lesson,
      entries: (Followed & {
        said: { subject?: Subject; comments: LessonComment[] };
      })[],
    ) {
      if (!entries.length) return [];
      const known = lessons.of(project.id).reverse();
      const [reviews, starts] = await Promise.all([
        reviewsOf(project, known),
        value.pulls.length
          ? readStarts(
              project,
              value.pulls.map((p) => p.number),
            )
          : [],
      ]);
      const { git } = services;
      const root = rootOfWork(projects, project, value.id);
      // The rules of one pull request have the same commit.
      const answers = new Map<string, Promise<boolean>>();
      const notFound = () => {
        throw new Refusal(
          502,
          "Ducky could not find the merge of a rule in the project. Send your answer again in a minute.",
        );
      };
      // `git.contains` also says no when Git does not answer. No later look would count this
      // pull request then.
      const hasMerge = async (start: string, commit: string) => {
        try {
          return !(await git.beyondRef(root, commit, start));
        } catch {
          const isKnown = await git.commitAt(root, start).then(
            () => true,
            () => false,
          );
          // Git answers for the merge, so it only does not have the start, such as one of a
          // branch that is gone. That work cannot count.
          if (isKnown) return notFound();
          await git.commitAt(root, commit).catch(notFound);
          return false;
        }
      };
      const contains = (start: string, commit: string) => {
        const key = `${start} ${commit}`;
        if (!answers.has(key)) answers.set(key, hasMerge(start, commit));
        return answers.get(key)!;
      };
      const found: (Followed & { look: RuleLook; state: RuleState })[] = [];
      for (const { said, ...row } of entries) {
        const isNew = !row.subjects.length;
        const subjects = isNew && said.subject ? [said.subject] : row.subjects;
        const before = isNew
          ? beforeOf(row.rule, row.lesson, subjects, known, reviews)
          : row.before;
        const later = starts.filter(
          ({ number, start, startedAt = "" }) =>
            start &&
            Date.parse(startedAt) > Date.parse(row.mergedAt) &&
            reviews.covers(number, subjects),
        );
        if (later.length) await git.commitAt(root, row.commit).catch(notFound);
        const pulls: number[] = [];
        await inBatches(later, async ({ number, start }) => {
          if (await contains(start!, row.commit)) pulls.push(number);
        });
        const own = {
          pulls: pulls.sort((a, b) => a - b),
          comments: said.comments.filter((c) => pulls.includes(c.pull)),
        };
        const since = together([row.since, own]);
        found.push({
          ...{ ...row, subjects, before, since },
          state: ruleStateOf({ before, since }),
          look: { lesson: value.id, rule: row.id, at: now(), ...own },
        });
      }
      return found;
    },
    // For the page, in the order of the states, the latest merge first.
    shown(projectId: string): ShownRule[] {
      const rows = numbered(all(projectId));
      return rows
        .map(({ before, changes, id, mergedAt, place, pull, ...row }) => {
          const old = rows.find((r) => r.id === changes);
          return {
            ...{ id, text: row.rule.text, how: row.rule.how },
            file: place?.file ?? row.rule.file,
            ...{ mergedAt, pull, state: row.state, since: row.since, before },
            earlier: old && { text: old.rule.text, since: old.since },
          };
        })
        .sort(
          (a, b) =>
            stateOrder.indexOf(a.state) - stateOrder.indexOf(b.state) ||
            Date.parse(b.mergedAt) - Date.parse(a.mergedAt),
        );
    },
    // How many rules are in each state. Undefined without a merged rule.
    states(projectId: string) {
      const version = lessons.learnedVersion();
      const last = counts.get(projectId);
      if (last?.version === version) return last.states;
      const rows = numbered(all(projectId));
      const states = rows.length
        ? countedStates(rows.map((r) => r.state))
        : undefined;
      counts.set(projectId, { version, states });
      return states;
    },
    // The rules that the project has now. One whose words are not at their last place any
    // more is left out. No look placed a new one yet, so it is here. It rejects when Git
    // does not answer.
    async rulesInProject(project: DuckyProject) {
      const rows = all(project.id).filter((r) => !r.end);
      if (!rows.length) return [];
      const find = await findIn(services, rootAt(projects, project));
      const found = await Promise.all(
        rows.map(({ place }) => place && find(place.file, place.text)),
      );
      return rows.flatMap((row, i) => {
        const { id, mergedAt, place, rule, subjects } = row;
        const file = place?.file ?? rule.file;
        const state = ruleStateOf(row);
        const { how, text } = rule;
        return found[i] === "absent"
          ? []
          : [{ id, text, how, file, mergedAt, subjects, state }];
      });
    },
    // Finds the merges of the accepted rules without a new look.
    async tick() {
      // The last points of the hour are for work that somebody waits for.
      if (services.limits.level() === "reserve") return;
      const failures: unknown[] = [];
      for (const project of projects.list()) {
        const { id } = project;
        if (
          pausedReason(project, "code") ||
          Date.now() - (asked.get(id) ?? 0) < askedEvery
        )
          continue;
        const recent = unrecorded(id).filter(
          ({ state }) =>
            "at" in state && Date.now() - Date.parse(state.at) < askedWithin,
        );
        if (!recent.length) continue;
        asked.set(id, Date.now());
        await follow(project, recent).catch((error: unknown) =>
          failures.push(error),
        );
      }
      if (failures.length) throw failures[0];
    },
  };
}

export type LearnedRules = ReturnType<typeof createLearnedRules>;

export type Counted = Awaited<ReturnType<LearnedRules["count"]>>[number];
