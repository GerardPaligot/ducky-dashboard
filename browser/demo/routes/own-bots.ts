import { chiefOf, noChief } from "../../../shared/blocked.ts";
import { isOwnBot, rightsOf, whyNotStart } from "../../../shared/own-bots.ts";
import { pausedNote } from "../../../shared/plans.ts";
import {
  type OwnBotsRequest,
  type OwnHistory,
  type OwnStart,
  type OwnTrial,
  type ShownOwnBots,
} from "../../../shared/schema/own-bots.ts";
import { workId } from "../../../services/none/index.ts";
import { subjectText } from "../../../shared/state/own-bots.ts";
import { toTask } from "../../../shared/written.ts";
import { ago } from "../data/basics.ts";
import * as recorded from "../data/own-bots.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, changed, read } from "../state.ts";
import { startAgent } from "./launch.ts";
import { projectOf } from "./projects.ts";

type Start = Omit<OwnStart, "request">;

let starts = recorded.starts;
let paused: string[] = [];
const trials = new Map<string, OwnTrial>();

const refuse = (status: number, message: string): never => {
  throw new Refusal(status, message);
};

const save = (next: Start) => {
  starts = [next, ...starts.filter((s) => s.id !== next.id)].sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : -1,
  );
  changed();
};

// Its agent begins at once, unless the owner paused what is planned.
function run(start: Start) {
  const data = read();
  if (data.plans?.paused)
    return save({
      ...start,
      state: { kind: "planned", plan: { kind: "waiting" } },
    });
  const bot = data.bots!.find((b) => b.id === start.botId)!;
  const project = projectOf(start.projectId);
  if (!isOwnBot(bot)) return;
  const taskId = workId(start.id);
  const title = `${bot.name} · ${subjectText(start.on, data)}`;
  const work = toTask({
    ...{ id: taskId, title, text: bot.instructions || "Its job." },
    ...{ projectId: project.id, sourceId: project.sourceId },
    ...{ createdAt: ago(0) },
  });
  change((old) =>
    startAgent(
      { ...old, tasks: [...old.tasks, work] },
      {
        ...{ requestId: start.id, projectId: project.id, taskId },
        ...{ profile: rightsOf(bot.job), ...bot.settings },
        bot: { id: bot.id, instructions: "" },
        ...{ instructions: "", prompt: "" },
      },
    ),
  );
  save({ ...start, taskId, startedAt: ago(0), state: { kind: "working" } });
}

const isOpen = ({ state }: Start) => state.kind !== "over";

function start(request: Extract<OwnBotsRequest, { type: "start" }>) {
  const { bots, plans, projects } = read();
  const bot = bots!.find((b) => b.id === request.bot);
  const project =
    projects!.find((p) => p.sourceId === bot?.sourceId) ??
    refuse(409, "This bot is not in the project any more.");
  const reason = whyNotStart({
    ...{ bot, events: [], on: request.on, open: starts.filter(isOpen) },
    ...{ sourceId: project.sourceId, used: new Set<number>() },
  });
  if (reason) refuse(409, reason);
  run(
    recorded.startOf({
      ...{ projectId: project.id, botId: bot!.id, on: request.on, by: "you" },
      causes: [bot!.id],
    }),
  );
  return plans?.paused ? { note: pausedNote } : { ok: true };
}

const nothing = "Nothing happened in the last 7 days.";

function tryIt({ on, projectId }: Extract<OwnBotsRequest, { type: "try" }>) {
  const { bots } = read();
  const { sourceId } = projectOf(projectId);
  if (!chiefOf(bots, sourceId)) refuse(409, noChief);
  if (projectId !== recorded.starts[0].projectId) return { note: nothing };
  const id = crypto.randomUUID();
  const { events } = recorded;
  trials.set(id, { id, events, state: { kind: "working", at: ago(0) } });
  const bot = crypto.randomUUID();
  const [newest] = events.toReversed();
  const [script] = events;
  setTimeout(() => {
    trials.set(id, {
      ...{ id, events, state: { kind: "answered", at: ago(0) } },
      answer:
        on === "task"
          ? {
              starts: [
                {
                  ...{ bot, on: "task:" + newest.task, events: [newest.id] },
                  why: "The new task names no goal.",
                },
              ],
              no: [],
            }
          : on === "project"
            ? {
                starts: [
                  {
                    ...{ bot, on: "project", events: [script.id] },
                    why: "A script said that a deployment failed.",
                  },
                ],
                no: [],
              }
            : { starts: [], no: [{ bot, why: "No event is about this." }] },
    });
  }, 1500);
  return { id };
}

const gone = "This start is not there any more.";

function answerAsk(id: string, allow: boolean) {
  const known = starts.find((s) => s.id === id) ?? refuse(404, gone);
  const { kind } = known.state;
  if (allow) {
    if (kind === "over") refuse(409, "This start is over.");
    return kind === "asks" ? run(known) : undefined;
  }
  if (kind === "working")
    refuse(409, "This agent already started. Stop it instead.");
  if (kind !== "over")
    save({
      ...known,
      state: { kind: "over", at: ago(0), reason: "You did not start it." },
    });
}

// What the overview shows of the projects in Ducky.
export function shownOwnBots(projects: { id: string }[]): ShownOwnBots {
  const gone = new Set(read().bots!.flatMap((b) => (b.deleted ? b.id : [])));
  return {
    ...{ asks: true, paused, failed: [] },
    waiting: starts
      .filter((s) => isOpen(s) && s.state.kind !== "working")
      .filter((s) => !gone.has(s.botId))
      .filter((s) => projects.some((p) => p.id === s.projectId))
      .map(({ botId, createdAt, id, on, projectId, state, why }) => ({
        ...{ id, projectId, botId, on, why, state, createdAt },
      })),
  };
}

export const ownBots: Route[] = [
  {
    method: "GET",
    path: "/api/own-bots",
    answer({ query }): OwnHistory {
      const id = query.get("bot");
      return {
        starts: starts.filter((s) => s.botId === id),
        refusals: id === recorded.sorter.id ? recorded.refusals : [],
      };
    },
  },
  {
    method: "GET",
    path: "/api/own-bots/skills",
    answer: ({ query }) =>
      projectOf(query.get("project")!).id === recorded.starts[0].projectId
        ? recorded.skills
        : [],
  },
  {
    method: "GET",
    path: "/api/own-bots/try",
    answer: ({ query }) =>
      trials.get(query.get("id")!) ??
      refuse(404, "This try is not there any more."),
  },
  {
    method: "POST",
    path: "/api/own-bots",
    answer({ value }: Call<OwnBotsRequest>) {
      switch (value.type) {
        case "pause": {
          const others = paused.filter((id) => id !== value.bot);
          paused = value.paused ? [...others, value.bot] : others;
          return changed();
        }
        case "start":
          return start(value);
        case "try":
          return tryIt(value);
        case "allow":
        case "refuse":
          return answerAsk(value.id, value.type === "allow");
      }
    },
  },
];
