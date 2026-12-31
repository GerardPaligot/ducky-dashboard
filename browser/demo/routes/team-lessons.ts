import { tasksOf } from "../../../services/index.ts";
import { botsOf } from "../../../shared/bots.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import {
  type ShownTeamLessons,
  type TeamLesson,
  type TeamLessonRequest,
} from "../../../shared/schema/team-lessons.ts";
import {
  hasLesson,
  leakInLesson,
  lessonsIn,
  namesOf,
  ownerKey,
  reachOf,
  refusedNow,
  teamLessonsPath,
  teamProblem,
  type Follower,
} from "../../../shared/team-lessons.ts";
import { type Places, teamNameOf } from "../../../shared/team.ts";
import { ago, owner } from "../data/basics.ts";
import { project as songs } from "../data/reviews.ts";
import * as saved from "../data/team-lessons.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed, read } from "../state.ts";

let list = saved.lessons;

const gone = "This lesson is not waiting for you any more. Refresh the page.";

const put = (next: TeamLesson) => {
  list = list.map((l) => (l.id === next.id ? next : l));
};

// Every repository of a team belongs to the owner here.
const followersIn = (data: Snapshot, team: string): Follower[] =>
  (data.follows ?? [])
    .filter((f) => f.team === team)
    .map(({ sourceId }) => {
      const source = data.sources?.find((s) => s.id === sourceId);
      const { repository } = source ?? {};
      const own = data.projects?.find((p) => p.sourceId === sourceId);
      return {
        ...{ sourceId, name: own?.name ?? sourceId },
        owner: repository && ownerKey(repository, owner),
        audience: sourceId === songs.sourceId ? "public" : "private",
      };
    });

// Those that wait for the owner, as the snapshot has them.
export const waitingLessons = (data: Snapshot) =>
  list
    .filter((l) => l.state === "proposed")
    .map(({ at, id, sources, team }) => ({
      ...{ id, team, at, name: teamNameOf(data, team) },
      projectIds: sources.map((s) => s.projectId),
    }));

// After each save of a bot, as the server does it.
export function settle() {
  const { bots } = read();
  for (const lesson of list) {
    const has = botsOf(bots, lesson.team).some((b) =>
      hasLesson(lessonsIn(b.instructions).lessons, lesson.text),
    );
    if (lesson.state === "proposed" && has)
      put({ ...lesson, state: "accepted", at: ago(0) });
    if (lesson.state === "accepted" && !has) put(refusedNow(lesson, ago(0)));
  }
  changed();
}

// What stops a save of the teams.
export function checkLessons(before: Places, after: Places) {
  const { problem } = teamProblem(before, after, list, (sourceId) => {
    const { sources } = read();
    const source = sources?.find((s) => s.id === sourceId);
    const { name = sourceId, repository } = source ?? {};
    return {
      name,
      owner: repository ? ownerKey(repository, owner) : null,
    };
  });
  if (problem) throw new Refusal(409, problem);
}

export const teamLessons: Route[] = [
  {
    method: "GET",
    path: teamLessonsPath,
    answer({ query }): ShownTeamLessons {
      const data = read();
      const team = query.get("team")!;
      const followers = followersIn(data, team);
      return {
        lessons: list
          .filter((l) => l.team === team)
          .map(({ refusedWith: _, sources, ...lesson }) => ({
            ...lesson,
            from: sources.map(({ projectId, rule }) => ({
              projectId,
              project:
                data.projects?.find((p) => p.id === projectId)?.name ??
                projectId,
              text: saved.words[rule],
            })),
            marks: reachOf(lesson.owner, lesson.owner, followers).marks,
          })),
        projects: followers.map(({ name, sourceId }) => ({ name, sourceId })),
        why: [],
      };
    },
  },
  {
    method: "POST",
    path: teamLessonsPath,
    answer({ value }: Call<TeamLessonRequest>) {
      const lesson = list.find((l) => l.id === value.id);
      if (lesson?.state !== "proposed") throw new Refusal(409, gone);
      if (value.type === "refuse") put(refusedNow(lesson, ago(0)));
      else {
        const { projects = [], tasks } = read();
        const leak = leakInLesson(
          value.text,
          tasks.flatMap((t) => (tasksOf(t.id).private ? [t.title] : [])),
          projects
            .filter((p) => lesson.sources.some((s) => s.projectId === p.id))
            .flatMap(namesOf),
        );
        if (leak)
          throw new Refusal(
            400,
            `The lesson has ${leak}. Other projects would get it, so leave it out.`,
          );
        put({ ...lesson, text: value.text });
      }
      changed();
    },
  },
];
