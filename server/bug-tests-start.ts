// Starts one agent of a test on known bugs: a review of an old commit, or the comparison of
// its findings.
import {
  approvedAs,
  fillApproved,
  reviewsArchitecture,
} from "../shared/architecture.ts";
import {
  canBeFork,
  comparisonPrompt,
  onlyThatCommit,
} from "../shared/bug-tests.ts";
import { kindRules } from "../shared/finding-kinds.ts";
import { launchBranch, launchPrompt } from "../shared/launch.ts";
import { fillLocal } from "../shared/local.ts";
import { reviewsSecurity } from "../shared/security.ts";
import { type BotSettings } from "../shared/schema/bots.ts";
import {
  type BugTest,
  type TestCase,
  type TestJob,
  type Version,
} from "../shared/schema/bug-tests.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { giveDesign } from "./approved.ts";
import { type Planning } from "./launch-planning.ts";
import { launch } from "./launch.ts";
import { hashOf, newKey } from "./leads.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { type Held, type Slots } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";
import { runsOn } from "./located.ts";
import { type Located } from "./linked.ts";

export type StartParts = {
  services: Services;
  stores: Stores;
  slots: Slots;
  directory: Directory;
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>;
  address: () => string;
};

// One agent to start. Without a version, it compares the findings.
export type Start = {
  test: BugTest;
  one: TestCase;
  job: TestJob;
  settings: BotSettings;
  version?: Version;
};

// It names no bot, no pull request and no revision, so its cost is of no bot, and nothing takes
// it for a review of that pull request.
const requestOf = ({ job, settings, test, version }: Start): LaunchRequest => ({
  ...{ requestId: job.id, projectId: test.projectId },
  profile: version ? "commit-reviewer" : "finding-matcher",
  ...{ ...settings, instructions: "" },
});

// The normal prompt of a review in Ducky, for the commit of this case.
export function reviewPrompt(
  { botId, use }: Pick<BugTest, "botId" | "use">,
  { settings, instructions }: Version,
  project: DuckyProject,
  { id, commit }: { id: string; commit: string },
) {
  const { model, orchestrator, provider, reasoning } = settings;
  return launchPrompt(
    {
      ...{ requestId: id, projectId: project.id, profile: use },
      ...{ orchestrator, provider, model, reasoning, revision: commit },
      ...{ bot: { id: botId, instructions }, instructions: "" },
    },
    {
      ...{ agents: [], errors: {}, prs: [], tasks: [] },
      projects: [project],
    },
    ...([false, ""] as const),
  );
}

// `began` notes that this agent works, right before its start. Without an answer of it, the
// test does not run any more. `Held` when it has to wait for a place or for its account.
export async function startAgent(
  parts: StartParts,
  catalog: Catalog,
  project: Located,
  start: Start,
  began: () => boolean,
): Promise<Held | Answer> {
  const { address, directory, projectSnapshot, services, slots, stores } =
    parts;
  const { bots, checks, designs, projects, workflows } = stores;
  const { job, one, test, version } = start;
  const { id } = job;
  const { repository, sourceId } = project;
  const request = { ...requestOf(start), ...runsOn(projects, project) };
  const place = {
    ...{ id, launcher: request, owner: test.id, sourceId },
    computer: request.computer,
  };
  const soon = slots.held(catalog, place);
  if (soon) return soon;
  const how =
    version && reviewsArchitecture(test.use) && one.runId
      ? (
          await giveDesign(services.git, { designs, projects }, project, {
            ...{ branch: launchBranch(one.runId), isCrossRepository: false },
          })
        ).how
      : approvedAs.none;
  const approved: ApprovedLaunch = {
    ...request,
    prompt: version
      ? reviewPrompt(test, version, project, { id, commit: one.commit })
      : comparisonPrompt(one.commit, repository),
  };
  let held: Held | undefined;
  const planning: Planning = {
    ...{ tests: true, planned: true, asApproved: true, approvedBot: true },
    readyAt:
      test.state.kind === "running" ? test.state.queue?.since : undefined,
    gate() {
      held = slots.held(catalog, place);
      if (held) return held.note;
      return began() ? undefined : "This test does not run any more.";
    },
    fill(prompt) {
      const key = newKey();
      checks.saveKey(id, hashOf(key));
      const filled = fillLocal(version ? fillApproved(prompt, how) : prompt, {
        ...{ address: address(), key },
      });
      if (!version) return filled;
      return [
        filled,
        kindRules({
          ...{ profile: test.use, requestId: id, repository },
          ...{ where: "ducky", corrects: "all" },
        }),
        onlyThatCommit(one.commit, repository),
        // The branch of a workflow is in this repository. Ducky does not know the others.
        ...(reviewsSecurity(test.use) && !one.runId ? [canBeFork] : []),
      ].join("\n");
    },
  };
  // Two new worktrees at once can fail on the lock of the Git config.
  const answer = await alone("start " + sourceId, () =>
    launch(
      ...([services, projects, bots, workflows, designs] as const),
      ...([catalog, directory, projectSnapshot] as const),
      ...([approved, planning] as const),
    ),
  );
  if (held || answer.status !== 502) return held ?? answer;
  const lacks = slots.held(catalog, place);
  return lacks?.tool ? lacks : answer;
}
