// A project with a merged rule that follows My team, beside other projects with rules of their
// own.
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type LearnedRule } from "../shared/schema/learned-rules.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  type ShownTeamLessons,
  type TeamLesson,
  type TeamLessonRequest,
} from "../shared/schema/team-lessons.ts";
import { teamId, type TeamRef } from "../shared/schema/team.ts";
import { teamLessonsPath } from "../shared/team-lessons.ts";
import { folder } from "../testing/folder.ts";
import { still, withRule } from "./learned-rules.fixture.ts";
import { type Rule } from "./lessons.fixture.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openLessons } from "./storage/lessons.ts";
import { type World } from "./workflows.fixture.ts";

export const lessonWords = "Look for each sentence that a change makes wrong.";

export const otherRule =
  "After a new option, read the manual again and correct what it says.";

type Owned = { account: string; owner: string; audience: "public" | "private" };

// What a test of the lessons of a team needs in any world.
export function lessonsAt(w: World) {
  const owners = new Map<string, Partial<Owned> | Error>();
  // The repositories whose owner was asked.
  const asked: string[] = [];
  let during: (() => void) | undefined;
  w.services.readOwner = async (repository) => {
    asked.push(repository);
    during?.();
    during = undefined;
    const own = owners.get(repository);
    if (own instanceof Error) throw own;
    return {
      ...{ account: "Example", owner: repository.split("/")[0] },
      ...{ audience: "private", ...own },
    };
  };
  const store = <T>(use: (store: ReturnType<typeof openLessons>) => T) => {
    const opened = openLessons(w.dbPath);
    try {
      return use(opened);
    } finally {
      opened.close();
    }
  };
  const path = teamLessonsPath.replace("/api/", "");
  const made = {
    ...{ asked, owners, store },
    // Something that happens while Ducky reads the owners.
    meanwhile(change: () => void) {
      during = change;
    },
    // Another project of the same service, or in a folder without one.
    project(name: string, repository = `example/${name.toLowerCase()}`) {
      const sourceId = folder(name.toLowerCase());
      memory.init(sourceId, `https://github.com/${repository}.git`);
      memory.connect(sourceId, w.github);
      memory.fetch(sourceId);
      memory.setDefault(sourceId, "main");
      const isFolder = repository === "";
      const [project] = link(w.dbPath, [
        {
          ...{ sourceId, name, workspaceId: sourceId, workspaceName: name },
          repository: isFolder ? "folder:" + sourceId : repository,
          tasks: (isFolder
            ? { tracker: "written", id: sourceId }
            : { tracker: "github" }) as DuckyProject["tasks"],
        },
      ]);
      return project;
    },
    // This checkout follows a team, without a bot of it.
    follows(sourceId: string, team: TeamRef = teamId) {
      w.sql("DELETE FROM follows WHERE sourceId=?", sourceId);
      w.sql("DELETE FROM teamFollows WHERE sourceId=?", sourceId);
      w.sql(
        `INSERT INTO ${team === teamId ? "follows" : "teamFollows"} VALUES (?,?)`,
        ...[sourceId, JSON.stringify({ sourceId, team, bots: [] })],
      );
    },
    // A rule that the project accepted. It is merged unless `row` is null.
    rule(
      { id: projectId }: Pick<DuckyProject, "id">,
      text = otherRule,
      row: Partial<LearnedRule> | null = {},
    ) {
      const [id, lesson] = [crypto.randomUUID(), crypto.randomUUID()];
      const at = new Date().toISOString();
      const value: Lesson = {
        ...{ id: lesson, projectId, createdAt: at, pulls: [], read: at },
        rules: [
          {
            ...{ id, type: "add", how: "check", text, answer: "accepted" },
            ...{ file: "secret/place.md", comments: [{ id: 990, pull: 99 }] },
          },
        ],
        state: { kind: "closed", at },
      } as Lesson;
      store((s) => {
        s.add(value);
        if (row)
          s.learn(
            [
              {
                ...{ id, projectId, lesson, pull: 1, commit: "a".repeat(40) },
                ...{ mergedAt: at, subjects: ["documentation"] },
                ...{ before: { pulls: [], comments: [] }, ...row },
              },
            ],
            [],
          );
      });
      return id;
    },
    lessons: (team: string = teamId): TeamLesson[] =>
      store((s) => s.teamLessonsOf(team)),
    save: (...list: TeamLesson[]) => store((s) => s.saveTeamLessons(list)),
    async shows(team: string = teamId): Promise<ShownTeamLessons> {
      const { body, status } = await w.get(`${path}?team=${team}`);
      assert.equal(status, 200, JSON.stringify(body));
      return body;
    },
    answers: (request: TeamLessonRequest) => w.post(path, request),
  };
  return made;
}

// The first project has a merged rule, and follows My team with `Poems`, which has one too.
export async function lessonWorld(t: TestContext, more: Rule = {}) {
  const { g, id: own } = await withRule(t, more);
  const l = lessonsAt(g.w);
  g.w.sql(
    "INSERT OR IGNORE INTO teams VALUES (?,?)",
    ...[teamId, JSON.stringify({ id: teamId, name: "My team" })],
  );
  const poems = l.project("Poems");
  l.follows(g.w.project.sourceId);
  l.follows(poems.sourceId);
  const theirs = l.rule(poems);
  const made = {
    ...{ ...l, g, w: g.w, own, poems, theirs },
    // What the agent of the first project says about the same mistake.
    said: (more: object = {}) => ({
      team: [{ rule: own, same: [theirs], text: lessonWords, ...more }],
    }),
    // An agent of the first project starts to learn from new pull requests.
    async learn() {
      g.work(3);
      assert.equal((await g.learn()).status, 200);
    },
    // It sends this, and Ducky takes it.
    async taught(more: object = {}, rules: Rule[] = []) {
      const known = l.store((s) => s.of(g.w.project.id));
      if (!known.some((k) => k.state.kind === "working")) await made.learn();
      const { body, status } = await g.ask({
        ...{ rules, followed: [still(own)], ...more },
      });
      assert.equal(status, 200, JSON.stringify(body));
      g.ends();
    },
    // Why Ducky does not take it. The agent goes on working.
    problems: (more: object, rules: Rule[] = []) =>
      g.problems(rules, { followed: [still(own)], ...more }),
  };
  return made;
}

// The owner reads a lesson that waits, for the test that takes away each source.
export async function inTeamLesson(t: TestContext) {
  const { said, taught, w } = await lessonWorld(t);
  await taught(said());
  const asked: [string, string][] = [
    [teamLessonsPath, `${teamLessonsPath}?team=${teamId}`],
  ];
  return { w, asked };
}
