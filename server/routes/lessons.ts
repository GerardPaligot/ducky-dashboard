import { z } from "zod";
import { lessonPath } from "../../shared/lessons.ts";
import { lessonAnswer, lessonRequest } from "../../shared/schema/lessons.ts";
import { teamLessonRequest } from "../../shared/schema/team-lessons.ts";
import { teamRef } from "../../shared/schema/team.ts";
import { teamLessonsPath } from "../../shared/team-lessons.ts";
import { type Access } from "../access.ts";
import { howToTeach } from "../lessons.ts";
import { ok, refuse, type Routes } from "../route.ts";

const access: Access = { only: "lesson" };

export const lessons: Routes = ({ correctionEngine, lessonEngine }) => [
  {
    method: "POST",
    path: "/api/lessons",
    answer({ value }) {
      const parsed = lessonRequest.safeParse(value);
      return parsed.success
        ? lessonEngine.handle(parsed.data)
        : refuse(400, "Check the rule, then try again.");
    },
  },
  // What the owner wrote to correct a bot, in the project or in some launches. Only for the
  // page.
  {
    method: "GET",
    path: "/api/lessons/corrections",
    owned: true,
    answer({ query }) {
      const { data } = z
        .object({ project: z.uuid(), works: z.array(z.uuid()).optional() })
        .safeParse({
          project: query.get("project"),
          works: query.get("works")?.split(","),
        });
      return data
        ? ok(correctionEngine.shown(data.project, data.works))
        : refuse(400, "Choose a project.");
    },
  },
  // The merged rules of a project, and what came back since. Only for the page.
  {
    method: "GET",
    path: "/api/lessons/rules",
    answer({ query }) {
      const { data } = z.uuid().safeParse(query.get("project"));
      return data
        ? ok(lessonEngine.rulesOf(data))
        : refuse(400, "Choose a project.");
    },
  },
  // The lessons of a team. Only for the page, and never a change of a bot.
  {
    method: "GET",
    path: teamLessonsPath,
    answer({ query }) {
      const { data } = teamRef.safeParse(query.get("team"));
      return data
        ? lessonEngine.team.show(data)
        : refuse(400, "Choose a team.");
    },
  },
  {
    method: "POST",
    path: teamLessonsPath,
    touches: "ducky",
    answer({ value }) {
      const { data } = teamLessonRequest.safeParse(value);
      return data
        ? lessonEngine.team.handle(data)
        : refuse(
            400,
            "Write the lesson in one line of 300 characters at most, then try again.",
          );
    },
  },
  // All that the agent that learns can do in Ducky. A new right is a new line here, and
  // needs a decision of the owner.
  {
    method: "GET",
    path: lessonPath,
    access,
    answer: ({ lesson }) => lessonEngine.describe(lesson!),
  },
  {
    method: "POST",
    path: lessonPath,
    access,
    answer({ lesson, value }) {
      const { data, error } = lessonAnswer.safeParse(value);
      if (data) return lessonEngine.receive(lesson!, data);
      return {
        status: 400,
        body: {
          error:
            "Ducky cannot read these proposals. Correct them and send them again.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToTeach,
        },
      };
    },
  },
];
