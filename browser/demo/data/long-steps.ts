import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type ProfileId } from "../../../shared/schema/profiles.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import {
  type RunState,
  type ShownRun,
} from "../../../shared/schema/workflows.ts";
import { ago } from "./basics.ts";
import { checker, reviewer } from "./checks.ts";
import {
  chief,
  dug,
  gardener,
  listed,
  project,
  stepOf,
  weighed,
} from "./roadmaps.ts";

// Three steps of the plan of the plants, for the time of each one: two reviewers work on
// the first, the second waits for CI, and the third for a place.
const reviewers = [
  { bot: reviewer, use: "reviewer" },
  { bot: checker, use: "tester" },
] as const;

type Sample = {
  key: string;
  pr: PR;
  state: RunState;
  // How the reviewers are, and since how many minutes each one that started does it.
  review: "working" | "done" | "waiting";
  started?: [number, number];
};

const samples: Sample[] = [
  {
    ...{ key: "harvest", pr: weighed, review: "working", started: [14, 9] },
    state: { kind: "waiting", step: "review" },
  },
  {
    ...{ key: "soil", pr: dug, review: "done", started: [55, 50] },
    state: { kind: "waiting", step: "final", ci: true },
  },
  {
    ...{ key: "shed", pr: listed, review: "waiting" },
    state: {
      ...{ kind: "waiting", step: "review" },
      queue: { since: ago(17), by: "mac" },
    },
  },
];

const works = samples.map(({ key, pr, review, started, state }) => {
  const { launchId: id, taskId, title } = stepOf(key);
  const link = { number: pr.number, url: pr.url };
  // The account of this one is almost used, so the third step never takes a place from the
  // samples of the limits.
  const team = (started ? reviewers : reviewers.slice(0, 1)).map((r) => ({
    ...r,
    requestId: crypto.randomUUID(),
  }));
  const run: ShownRun = {
    ...{ id, projectId: project.id, taskId, title, botId: gardener.id },
    ...{ createdAt: ago(130), pull: link, state },
    steps: [
      { id: "code", by: gardener.id, requestId: id },
      { id: "open", by: "author", requestId: crypto.randomUUID() },
      ...team.map(({ bot, requestId, use }) => ({
        ...{ id: "review" as const, by: bot.id, use, requestId, review },
      })),
      { id: "fix", by: "author", requestId: crypto.randomUUID() },
      {
        ...{ id: "final", by: chief.id, use: "final-checker" },
        requestId: crypto.randomUUID(),
      },
    ],
  };
  const launches: {
    requestId: string;
    bot: Bot;
    profile: ProfileId;
    minutes: number;
    status: Agent["status"];
  }[] = [
    {
      ...{ requestId: id, bot: gardener, profile: "auto" },
      ...{ minutes: 130, status: "done" },
    },
    ...team.flatMap(({ bot, requestId, use }, i) =>
      started
        ? [
            {
              ...{ requestId, bot, profile: use, minutes: started[i] },
              status: review === "working" ? "running" : "done",
            } as const,
          ]
        : [],
    ),
  ];
  const workspace = { id: "plants-" + pr.number, name: title };
  return {
    run,
    agents: launches.map(
      ({ bot, minutes, profile, requestId, status }): Agent => ({
        ...{
          id: "demo-" + requestId,
          orchestrator: "paseo",
          launchId: requestId,
        },
        ...{ canStop: true, canOpen: false, status, workspace, taskId },
        updatedAt: ago(status === "running" ? 1 : minutes - 20),
        title: agentName({ taskId, bot, profile }),
        ...{ provider: bot.settings.provider, account: bot.settings.account },
        ...{ branch: pr.branch, prNumber: pr.number, prVia: "branch" },
        ...{ prRepository: project.repository, branchPRs: [pr.url] },
        taskLinks: [{ taskId, via: "agent" }],
      }),
    ),
    // Without `workflow`, so that they take no place from the samples of the limits.
    assignments: launches.map(
      ({ bot, minutes, profile, requestId }): Assignment => ({
        ...{ requestId, projectId: project.id, taskId, profile, botId: bot.id },
        ...{ agentId: "demo-" + requestId, workspaceId: workspace.id },
        ...{ orchestrator: "paseo", status: "started" },
        provider: bot.settings.provider,
        prNumber: profile === "auto" ? undefined : pr.number,
        createdAt: ago(minutes),
      }),
    ),
  };
});

export const runs = works.map((w) => w.run);
export const agents = works.flatMap((w) => w.agents);
export const assignments = works.flatMap((w) => w.assignments);
