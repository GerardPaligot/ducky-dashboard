import { computerOf } from "../shared/places.ts";
import { codeName, toolOf } from "../services/index.ts";
import { folderRepository } from "../services/none/index.ts";
import { createHash } from "node:crypto";
import { isLaunchBranch, taskWriters } from "../shared/launch.ts";
import { publishPrompt } from "../shared/publish.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { id } from "../shared/schema/basics.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { profiles } from "../shared/schema/profiles.ts";
import {
  publishRequest,
  type Publication,
  type Unsent,
} from "../shared/schema/publish.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { countChanges } from "./changes.ts";
import { expandHome } from "./config.ts";
import { accessTo, originProblem, seenAt } from "./linked.ts";
import { uncheckedTools, unreadOrigin } from "./messages.ts";
import { type Git } from "./git.ts";
import {
  real,
  type Catalog,
  branchOf,
  countBeyondAll,
  countHere,
} from "./orchestrators/index.ts";
import { pushedWork, type Pushed } from "./pushed.ts";
import { NotStarted } from "./refusal.ts";
import { type Projects, type Services } from "./services.ts";
import {
  atMost,
  byKey,
  inBatches,
  quietly,
  type Late,
  type LateIn,
} from "./sources/cache.ts";
import { type ReviewedIn } from "./reviews.ts";
import { alone, busy } from "./worktrees.ts";
import { homeOf } from "./located.ts";

const settled = (agent: Agent) =>
  ["idle", "done", "failed"].includes(agent.status);

const canSend = (agent: Agent) => ["idle", "done"].includes(agent.status);

// An agent that Ducky did not start may have written before it was reused.
export const onlyReads = (agent: Agent, assignments: Assignment[]) => {
  const given = assignments.filter(
    (a) => a.agentId === agent.id || a.existingAgentId === agent.id,
  );
  return (
    !!agent.chat ||
    (given.some((a) => !a.existingAgentId) &&
      given.every((a) => !profiles.find((p) => p.id === a.profile)!.edits))
  );
};

// The launch whose new agent wrote the code of this branch. Its bot can choose the name on the
// code service.
const writerOf = (assignments: Assignment[], branch: string) =>
  assignments.find(
    (a) =>
      a.status !== "failed" &&
      isLaunchBranch(a.requestId, branch) &&
      taskWriters.some((p) => p.id === a.profile),
  )?.requestId;

// The one agent of a worktree that may send its work.
export const ownerOf = (agents: Agent[], assignments: Assignment[]) =>
  agents
    .filter((a) => !onlyReads(a, assignments))
    .sort(
      (a, b) =>
        Number(canSend(b)) - Number(canSend(a)) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    )
    .at(0);

function whyBlocked(
  agent: Agent,
  path: string,
  catalog: Catalog,
  assignments: Assignment[],
  publications: Publication[],
  // The agents that only read there.
  readers?: Set<string>,
) {
  const tool = orchestratorNames[agent.orchestrator];
  const last =
    publications.find(
      (p) => p.agentId === agent.id && p.previousUpdate === agent.updatedAt,
    ) ??
    assignments.find(
      (a) =>
        a.existingAgentId === agent.id && a.previousUpdate === agent.updatedAt,
    );
  if (last)
    return last.status === "uncertain"
      ? `The last message was not confirmed. Check the agent in ${tool}.`
      : unread;
  if (busy(catalog, path, assignments, publications, readers)) return occupied;
  // The readers do not keep it from getting a message.
  const crowded =
    readers && catalog.agents.find((a) => a.id === agent.id)?.crowded;
  if ((!agent.reusable && !crowded) || !id.safeParse(agent.id).success)
    return toolOf(agent.orchestrator).onlyChats
      ? `${tool} sends messages to chat agents only.`
      : `${tool} cannot send a message to this agent.`;
}

// A worktree in one state. `origin` is the state of the branches of origin, or the commits of
// the default branch in a folder without a code service.
export type Place = { path: string; head: string; origin: string };

// Reading the files of a large checkout is slow, and a settled agent rarely has
// new ones. Its activity, its commit and origin are in the key, so a change of them
// is never late. A refresh runs every 15 seconds, so each one is examined again
// before a minute has passed.
const examinedSeconds = 40;

const keyOf = ({ path, head, origin }: Place, ...more: string[]) =>
  [path, head, origin, ...more].join("\0");

const activityIn = (path: string, rows: Agent[]) =>
  rows
    .filter((a) => a.checkout === path && a.status !== "running")
    .map((a) => a.id + a.updatedAt)
    .sort()
    .join(" ");

type Files = { branch: string; base: string };

function openExaminer(git: Git) {
  const kept = <T>(
    load: (...parts: string[]) => Promise<T>,
    seconds: number,
    limit: number,
  ) => byKey((key) => load(...key.split("\0")), seconds, undefined, limit);
  // Each one reads the files of a checkout, so only a few run together.
  const uncommitted = atMost(8, (path: string) => git.uncommitted(path));
  const differ = atMost(8, (path: string, branch: string, base: string) =>
    countChanges(git, path, "origin/" + branch).catch(() =>
      countChanges(git, path, base),
    ),
  );
  const changes = kept(uncommitted, examinedSeconds, 1024);
  const files = kept(
    (path, _head, _origin, _activity, branch, base) =>
      differ(path, branch, base),
    examinedSeconds,
    1024,
  );
  // These answers depend on the commit and on origin only, so they never expire.
  const ahead = kept(git.beyondOrigin, Infinity, 2048);
  const count = kept(git.countBeyondOrigin, Infinity, 1024);
  const here = kept(
    (_path, head, origin, root) =>
      countBeyondAll(git, root, head, origin.split(" ").filter(Boolean)),
    Infinity,
    1024,
  );
  return {
    // The uncommitted changes of a worktree. A page passes `late`, and then does not
    // wait for Git again.
    changes: (place: Place, rows: Agent[], late?: Late) =>
      changes(keyOf(place, activityIn(place.path, rows)), late),
    // How many files differ from the branch.
    files: (place: Place, rows: Agent[], between: Files, late?: Late) => {
      const activity = activityIn(place.path, rows);
      const { branch, base } = between;
      return files(keyOf(place, activity, branch, base), late);
    },
    // A commit that no branch of origin has, or nothing.
    ahead: (place: Place) => ahead(keyOf(place)),
    countAhead: (place: Place) => count(keyOf(place)),
    // For a folder without a code service: the commits that its default branch misses.
    countHere: (place: Place, root: string) => here(keyOf(place, root)),
  };
}

const examiners = new WeakMap<Git, ReturnType<typeof openExaminer>>();

// What was read lately, which everything that uses the same Git shares.
export function examinerOf(git: Git) {
  const examiner = examiners.get(git) ?? openExaminer(git);
  examiners.set(git, examiner);
  return examiner;
}

// Finds the work that the code service does not have, and the agent that can send it.
// `sent` holds the agents whose worktree has nothing left. A worktree that could
// not be read is in neither.
export async function readWork(
  services: Pick<Services, "branchNameOf" | "disk" | "git" | "readBranch"> &
    Partial<Pick<Services, "readOutcomes" | "writtenTasks">>,
  projects: Projects,
  catalog: Catalog,
  rows: Agent[],
  workTaskOf: (agent: Agent) => string | undefined,
  reviewedIn: ReturnType<ReviewedIn>,
  {
    late,
    sending,
  }: {
    late?: LateIn;
    // For a request that is about to be sent. It must not block itself. With `stays`, it is
    // about a commit, and the work stays on this Mac. With `commits`, it sends nothing. With
    // `from`, work that is already on the code service counts until it has a pull request: the
    // commits there are those that the work started from, beside the default branch.
    sending?: {
      requestId: string;
      stays?: boolean;
      commits?: boolean;
      from?: string[];
    };
  },
) {
  const { git } = services;
  const examiner = examinerOf(git);
  const unsent = new Map<string, Unsent>();
  const sent = new Set<string>();
  const assignments = projects.allAssignments();
  const publications = projects
    .publications()
    .filter((p) => p.requestId !== sending?.requestId);
  const places = new Map<string, Agent[]>();
  await Promise.all(
    rows.filter(settled).map(async (agent) => {
      const path = agent.workspace?.id;
      if (!path || !agent.cwd) return;
      // An agent that works outside its workspace has no worktree of its own.
      if ((await real(services.disk, expandHome(agent.cwd))) !== path) return;
      places.set(path, [...(places.get(path) ?? []), agent]);
    }),
  );
  const checkouts = new Set(catalog.sources.map((s) => s.project.id));
  const found = await Promise.all(
    catalog.sources.map(async ({ project }) => {
      const { id: root, repository } = project;
      const paths = [...places.keys()].filter(
        (path) => catalog.workspaces.get(path)?.root === root,
      );
      const stays = sending ? !!sending.stays : !repository;
      if ((!repository && !stays) || !paths.length) return [];
      const [trees, base, origin] = await Promise.all([
        catalog.git.worktrees(root).catch(() => undefined),
        catalog.git.defaultBranch(root).catch(() => null),
        catalog.git.originState(root).catch(() => undefined),
      ]);
      if (!trees || !base || origin === undefined) return [];
      return paths.flatMap((path) => {
        const tree = trees.get(path);
        return tree?.branch &&
          !tree.main &&
          !checkouts.has(path) &&
          tree.branch !== branchOf(base)
          ? [{ path, root, repository, stays, base, origin, ...tree }]
          : [];
      });
    }),
  );
  await inBatches(found.flat(), async (found) => {
    const { path, root, stays, base, origin, branch, head } = found;
    const sourceId = homeOf(projects, root);
    const repository = found.repository ?? folderRepository(sourceId);
    const place = { path, head, origin };
    const agents = places.get(path)!;
    const local = await Promise.all([
      sending
        ? git.uncommitted(path)
        : examiner.changes(place, rows, late && quietly),
      stays
        ? sending && countHere(git, root, head)
        : sending
          ? git.beyondOrigin(path, head)
          : examiner.ahead(place),
    ]).catch(() => undefined);
    if (!local) return;
    const [changes, ahead] = local;
    const writer = writerOf(assignments, branch);
    const there = writer && services.branchNameOf?.(writer)?.remote;
    const remote = stays
      ? { pushed: !ahead, prNumber: undefined }
      : changes || ahead
        ? await services
            .readBranch(
              repository,
              branch,
              head,
              sending ? "fresh" : late?.(repository),
            )
            .catch(() => undefined)
        : { pushed: true };
    const from = stays ? undefined : sending?.from;
    let pushed: Pushed | undefined;
    if (!changes && remote?.pushed) {
      if (from) {
        const own = await countBeyondAll(git, path, head, [
          base,
          ...from,
        ]).catch(() => undefined);
        pushed = pushedWork(
          own,
          own
            ? await services
                .readOutcomes?.(repository, [branch], "fresh")
                .get(branch)
                ?.catch(() => undefined)
            : undefined,
        );
      }
      if (!pushed || pushed === "empty") {
        for (const agent of agents) sent.add(agent.id);
        return;
      }
    }
    const prNumber =
      typeof pushed === "object" ? pushed.open : remote?.prNumber;
    // Nobody can ask for more than the commit there, and its workflow does.
    if (stays && !sending) return;
    const here = reviewedIn(sourceId, branch);
    const agent =
      agents.find((a) => a.id === here?.author) ?? ownerOf(agents, assignments);
    if (!agent) return;
    // Only its own files, when it opens on the branch of another one.
    const { below } = here ?? {};
    const files = await examiner
      .files(
        place,
        rows,
        {
          branch: there ?? branch,
          base: below ? "origin/" + below.branch : base,
        },
        late && quietly,
      )
      .catch(() => undefined);
    if (files === undefined) return;
    const taskId = workTaskOf(agent);
    const [part] = taskId ? (services.writtenTasks?.(taskId) ?? []) : [];
    const seen = seenAt(projects, catalog, sourceId);
    unsent.set(agent.id, {
      repository,
      branch,
      remote: there,
      asks: writer && !prNumber ? true : undefined,
      base: branchOf(base),
      ...(below && { below: { number: below.number, branch: below.branch } }),
      files,
      prNumber,
      ...{ taskId, partOf: part?.parentId },
      ...(here?.reviewed && { reviewed: here.reviewed }),
      draft: projects.prefersDraft(sourceId),
      blocked: seen.errors.length
        ? uncheckedTools(seen)
        : !remote || pushed === "unread"
          ? unreadBranch(repository)
          : pushed === "ended"
            ? endedPull
            : (whyBlocked(
                ...([agent, path, catalog, assignments, publications] as const),
                // The push changes nothing of what they read.
                !changes && head === here?.readers?.commit
                  ? here.readers.agents
                  : undefined,
              ) ??
              here?.blocked ??
              (sending?.commits ? undefined : here?.early)),
    });
  });
  return { unsent, sent };
}

const nothing = " Ducky sent nothing.";

export const nothingToSend = "This agent has no work to send." + nothing;

const unreadBranch = (repository: string) =>
  `Ducky could not check the branch on ${codeName(repository)}.`;

const endedPull = "The pull request of this branch ended.";

const occupied = "Another agent is working in this worktree.";

const unread = "The agent has not started on the last message yet.";

// Sends one request to the agent that did the work. Its checkout has changes, so
// the rules of a reused agent do not apply here.
export async function publish(
  services: Services,
  projects: Projects,
  read: () => Promise<{
    catalog: Catalog;
    rows: Agent[];
    workTaskOf: (agent: Agent) => string | undefined;
    reviewedIn: ReturnType<ReviewedIn>;
  }>,
  value: unknown,
  // Only for a workflow, which sends it without a click, with the prompt that the owner
  // approved for this branch. The gate runs just before the message, with no wait in
  // between. A reason refuses it.
  workflow?: {
    projectId: string;
    // The tool of the agent.
    tool: OrchestratorId;
    branch: string;
    // For the commit of work that stays on this Mac.
    stays?: boolean;
    // It asks for the commit only, and not for a pull request.
    commits?: boolean;
    // Where the work started, when the default branch did not have that commit yet.
    start?: string;
    gate: () => string | undefined;
  },
  // Completes the prompt just before the message. What it adds is only for the agent.
  // `launch` is the one that wrote the code, if Ducky knows it.
  fill = (prompt: string, _launch?: string) => prompt,
) {
  const error = (status: number, error: string) => ({
    status,
    body: { error },
  });
  const ok = (publication: Publication, accountChanged?: boolean) => ({
    status: 200,
    body: { publication, accountChanged },
  });
  const createdAt = new Date().toISOString();
  const parsed = publishRequest.safeParse(value);
  if (!parsed.success) return error(400, "Open the confirmation again.");
  const request = parsed.data;
  const { requestId, agentId, updatedAt, draft, prompt } = request;
  const digest = createHash("sha256")
    .update(JSON.stringify(request))
    .digest("hex");
  const replay = () => {
    const previous = projects.previousPublication(requestId, digest);
    if (previous === null)
      return error(409, "This request ID was already used.");
    if (previous) return ok(previous);
  };
  const check = async () => {
    const { catalog, rows, workTaskOf, reviewedIn } = await read();
    const seen = seenAt(
      ...([projects, catalog] as const),
      catalog.agents.find((a) => a.id === agentId)?.sourceId,
    );
    if (seen.errors.length)
      throw new NotStarted(uncheckedTools(seen) + nothing, true);
    // Its agent can be missing for the same reason, so this comes first.
    const access =
      workflow &&
      accessTo(
        ...([projects, catalog, workflow.projectId, workflow.tool] as const),
        { computer: computerOf(agentId) },
      );
    if (access && access.kind !== "ready")
      throw new NotStarted(access.reason + nothing, access.kind !== "gone");
    const agent = rows.find((a) => a.id === agentId);
    if (!agent?.workspace)
      throw new NotStarted("This agent is no longer available." + nothing);
    if (!canSend(agent) || agent.updatedAt !== updatedAt)
      throw new NotStarted(
        "This agent worked since you opened the confirmation." + nothing,
        true,
      );
    const { id: path } = agent.workspace;
    const { root } = catalog.workspaces.get(path)!;
    if (catalog.sources.find((s) => s.project.id === root)?.unread)
      throw new NotStarted(unreadOrigin + nothing, true);
    const problem = originProblem(projects, catalog, root);
    if (problem) throw new NotStarted(problem + nothing, true);
    const work = await readWork(
      services,
      projects,
      catalog,
      rows.filter((a) => a.workspace?.id === path),
      workTaskOf,
      reviewedIn,
      {
        sending: {
          ...{ requestId, stays: workflow?.stays },
          commits: workflow?.commits,
          from: workflow && (workflow.start ? [workflow.start] : []),
        },
      },
    );
    const unsent = work.unsent.get(agentId);
    if (!unsent)
      throw new NotStarted(
        nothingToSend,
        // Git could not read the worktree when nobody has the work.
        !work.sent.has(agentId) && !work.unsent.size,
      );
    if (unsent.blocked)
      throw new NotStarted(
        unsent.blocked + nothing,
        [
          ...[unreadBranch(unsent.repository), endedPull],
          ...[occupied, unread],
        ].includes(unsent.blocked),
      );
    if (
      workflow
        ? unsent.prNumber || unsent.branch !== workflow.branch
        : publishPrompt(unsent, draft) !== prompt
    )
      throw new NotStarted(
        "The branch or its pull request changed." +
          nothing +
          " Check the updated request.",
        // The workflow finds the pull request that is open now.
        !!unsent.prNumber,
      );
    const { prNumber, taskId } = unsent;
    const launch = writerOf(projects.allAssignments(), unsent.branch);
    const sourceId = homeOf(projects, root);
    return { agent, launch, sourceId, prNumber, taskId };
  };
  const pass = () => {
    const refusal = workflow?.gate();
    if (refusal) throw new NotStarted(refusal);
  };
  const existing = replay();
  if (existing) return existing;
  const begin = async () => {
    // A repeated request may have waited for the first one.
    const previous = replay();
    if (previous) return previous;
    const { agent, launch, sourceId, prNumber, taskId } = await check();
    pass();
    const orchestrator = services.orchestrators.find(
      (o) => o.id === agent.orchestrator,
    )!;
    const record: Publication = {
      requestId,
      agentId,
      sourceId,
      taskId,
      prNumber,
      // Only a choice of the owner is remembered.
      draft: prNumber || workflow ? undefined : draft,
      status: "uncertain",
      createdAt,
      previousUpdate: updatedAt,
    };
    if (!projects.reservePublication(record, digest))
      return replay() ?? error(409, "This agent already has a request.");
    try {
      const { account } = await orchestrator.send(
        agent,
        fill(prompt, launch),
        async () => {
          await check();
          pass();
        },
        { none: "it only sends work that is done" },
      );
      const confirmed: Publication = { ...record, status: "started" };
      projects.savePublication(confirmed);
      projects.rememberAccount(agentId, account);
      return ok(confirmed, account !== agent.account || undefined);
    } catch (problem) {
      if (!(problem instanceof NotStarted)) return ok(record);
      projects.releasePublication(requestId);
      throw problem;
    }
  };
  try {
    // Launches wait for their turn in the same worktree.
    const agent = (await read()).rows.find((a) => a.id === agentId);
    return await alone(agent?.workspace?.id ?? agentId, begin);
  } catch (problem) {
    if (problem instanceof NotStarted)
      return error(workflow && problem.temporary ? 502 : 409, problem.message);
    throw problem;
  }
}
