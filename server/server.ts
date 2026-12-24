import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { extname } from "node:path";
import { z } from "zod";
import { visibleActivity } from "../shared/attention.ts";
import { fixesOf, solvedFix } from "../shared/conflicts.ts";
import {
  globalPrompt,
  justLaunched,
  unreadCommenter,
} from "../shared/launch.ts";
import { assignedTaskIds, repositoryOf, taskPRs } from "../shared/links.ts";
import {
  accountDefault,
  accountId,
  action,
  authorOffer,
  comparisonStart,
  keptRequest,
  notificationChoices,
  orchestratorId,
  orchestratorNames,
  profiles,
  planRequest,
  projectRequest,
  provider,
  quietRequest,
  selection,
  snapshot,
  updateRequest,
  worktreeOffer,
  worktreeRemoval,
  type Agent,
  type Assignment,
  type DuckyProject,
  type OrchestratorId,
  type PR,
  type Snapshot,
  type WorktreeList,
} from "../shared/schema.ts";
import {
  issueRepository,
  ownsIssue,
  taskFromPath,
  trackerNames,
  type Tracker,
} from "../shared/tasks.ts";
import { compare } from "./activity.ts";
import { bindProject, boundProjects } from "./bindings.ts";
import { readChanges, readPatch } from "./changes.ts";
import { listWorktrees, removeWorktree } from "./cleanup.ts";
import { expandHome } from "./config.ts";
import { connect, localReferences } from "./connections.ts";
import {
  chooseAccount,
  context,
  findAuthor,
  launch,
  readAccounts,
  validateModel,
} from "./launch.ts";
import { toolErrors, unknownProject } from "./messages.ts";
import {
  NotStarted,
  cleanCheckout,
  defaultBranch,
  describeAgents,
  discover,
  sourceRef,
  startCommit,
  type Catalog,
} from "./orchestrators/index.ts";
import { createPlanner } from "./plans.ts";
import {
  messageFor,
  subscription,
  type Message,
  type Subscription,
} from "./push.ts";
import { type Services } from "./services.ts";
import {
  InvalidAsanaQuery,
  RestrictedTask,
  UnknownAsanaSource,
} from "./sources/asana.ts";
import { inBatches } from "./sources/cache.ts";
import { IssueProblem } from "./sources/github-issues.ts";
import { openActivity } from "./storage/activity.ts";
import { openPlans } from "./storage/plans.ts";
import { backUpDaily } from "./storage/backups.ts";
import { openDevices } from "./storage/devices.ts";
import { openProjects } from "./storage/projects.ts";
import { openPulls } from "./storage/pulls.ts";
import { publish, readWork } from "./publish.ts";
import { findWorktree } from "./worktrees.ts";

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css"],
  [".js", "text/javascript"],
  [".woff2", "font/woff2"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".webmanifest", "application/manifest+json"],
]);

// The __Host- prefix stops other sites on the same domain from setting it.
const deviceCookie = "__Host-ducky";

const deviceToken = (req: IncomingMessage) =>
  req.headers.cookie
    ?.split(/; */)
    .find((c) => c.startsWith(deviceCookie + "="))
    ?.slice(deviceCookie.length + 1);

// Browsers keep a cookie for 400 days at most. Each snapshot renews it.
const rememberDevice = (res: ServerResponse, token: string) =>
  res.setHeader(
    "Set-Cookie",
    `${deviceCookie}=${token}; Path=/; Max-Age=${400 * 86400}; Secure; HttpOnly; SameSite=Lax`,
  );

const deviceName = (agent = "") =>
  ["iPhone", "iPad", "Android", "Macintosh", "Windows", "Linux"]
    .find((name) => agent.includes(name))
    ?.replace("Macintosh", "Mac or iPad") ?? "Unknown device";

// `local` serves this computer without a login. `remote` serves paired devices
// at the public origin. The listener decides which rules apply, never a header.
export function createDucky(services: Services, publicOrigin?: string) {
  const csrf = randomBytes(32).toString("hex");
  const projects = openProjects(services.dbPath ?? ":memory:");
  const devices = openDevices(services.dbPath ?? ":memory:");
  const activity = openActivity(services.dbPath ?? ":memory:");
  const plans = openPlans(services.dbPath ?? ":memory:");
  const pulls = openPulls(services.dbPath ?? ":memory:");
  // The pull requests of the last overview.
  let overviewed = new Set<string>();
  // The other lists have their own caches, which can be older than the one of the
  // overview. So they only teach what the overview does not hold.
  function lastKnown(prs: PR[]) {
    pulls.remember(prs.filter((p) => !overviewed.has(p.url.toLowerCase())));
    return pulls.complete(prs);
  }
  // Anyone can mention an issue. It is a task only in a repository that is linked.
  const isTask = (id: string) =>
    !issueRepository(id) || projects.list().some((p) => ownsIssue(p, id));
  function assignedAgents(
    found: Agent[],
    assignments: Assignment[],
    workspaceId?: string,
  ) {
    const inventory = found.map((agent) => ({
      ...agent,
      account: agent.account ?? projects.agentAccount(agent.id),
      taskId: agent.taskId && isTask(agent.taskId) ? agent.taskId : undefined,
    }));
    const only = (matches: (agent: Agent) => boolean) => {
      const found = inventory.filter(matches);
      return found.length === 1 ? found[0].id : undefined;
    };
    // The branch of a shared Orca worktree has the launch id of another agent, or
    // none. The agent of this launch is the one that appeared there since.
    const joined = (a: Assignment) =>
      only(
        (agent) =>
          agent.workspace?.id === a.worktreeId &&
          agent.orchestrator === a.orchestrator &&
          agent.provider.split("/")[0] === a.provider &&
          (a.orchestrator === "orca"
            ? justLaunched(a) && !a.agentsBefore?.includes(agent.id)
            : agent.launchId === a.requestId),
      );
    // Every chat in an Orca workspace has its launch id. With several, Ducky
    // cannot tell which one it started, so the launch stays unconfirmed.
    const launched = (
      requestId: string,
      matches: (agent: Agent) => boolean = () => true,
    ) => only((agent) => agent.launchId === requestId && matches(agent));
    const runs = projects.taskRuns().map((run) => {
      const agentId = run.agentId ?? launched(run.requestId);
      if (agentId && !run.agentId)
        projects.confirmGlobal(run.requestId, agentId);
      return { ...run, agentId };
    });
    const started = new Map(
      assignments
        .filter((a) => !a.agentId && !a.existingAgentId)
        .map((a) => [
          a,
          a.worktreeId
            ? joined(a)
            : launched(
                a.requestId,
                (agent) =>
                  // An Orca launch id comes from the branch, which a Paseo launch also names.
                  a.orchestrator === agent.orchestrator &&
                  (!agent.taskId || agent.taskId === a.taskId) &&
                  agent.provider.split("/")[0] === a.provider,
              ),
        ]),
    );
    return inventory.flatMap((row) => {
      const agent = {
        ...row,
        taskId: row.taskId ?? runs.find((r) => r.agentId === row.id)?.taskId,
      };
      const given = assignments.filter(
        (a) =>
          a.agentId === agent.id &&
          (!a.workspaceId || agent.workspace?.id === a.workspaceId),
      );
      const record = assignments.find(
        (a) => given.includes(a) || started.get(a) === agent.id,
      );
      if (!record)
        return !workspaceId || agent.workspace?.id === workspaceId
          ? [agent]
          : [];
      if (
        !record.agentId ||
        !record.workspaceId ||
        (record.worktreeId && !record.listed)
      ) {
        record.agentId = agent.id;
        record.workspaceId = agent.workspace?.id;
        record.status = "started";
        if (record.worktreeId) record.listed = true;
        projects.confirm(record);
      }
      return [
        {
          ...agent,
          launchId: record.requestId,
          // PR feedback names no task. The agent keeps the last one it was given.
          taskId:
            record.taskId ??
            given.find((a) => a.taskId)?.taskId ??
            agent.taskId,
          prNumber: record.prNumber,
          prRepository: record.prNumber
            ? projects.list().find((p) => p.id === record.projectId)?.repository
            : undefined,
        },
      ];
    });
  }
  // A colleague's pull request is not listed. Without it, an agent on its branch
  // would appear on the one of its task.
  async function withUnlistedPRs(data: Snapshot): Promise<Snapshot> {
    const agents = [...data.agents];
    const errors = { ...data.errors };
    await inBatches([...agents.entries()], async ([i, agent]) => {
      const { branch, branchRepository, prNumber, branchPRs } = agent;
      if (!branch || !branchRepository || prNumber || branchPRs) return;
      if (
        !assignedTaskIds(agent, data).some(
          (id) => taskPRs(id, data).length === 1,
        )
      )
        return;
      try {
        const urls = await services.readBranchPRs(branchRepository, branch);
        if (urls.length) agents[i] = { ...agent, branchPRs: urls };
      } catch {
        errors.github ??=
          "Could not check the pull requests of some agents. Check gh auth status.";
      }
    });
    return { ...data, agents, errors };
  }
  async function projectSnapshot(
    project: DuckyProject,
    catalog: Catalog,
  ): Promise<Snapshot> {
    const inventory = await describeAgents(catalog, project.sourceId);
    const assignments = projects.assignments(project.id);
    const rows = assignedAgents(inventory, assignments, project.workspaceId);
    const clean = new Map<string, Promise<boolean>>();
    await Promise.all(
      rows.map(async (agent) => {
        if (
          !agent.reusable ||
          !agent.cwd ||
          !["idle", "done"].includes(agent.status)
        )
          return;
        const check = clean.get(agent.cwd) ?? cleanCheckout(agent.cwd);
        clean.set(agent.cwd, check);
        agent.reusable = await check;
      }),
    );
    const active = assignments.filter(
      (a) => a.status === "started" || a.status === "uncertain",
    );
    const refs = localReferences(
      rows.filter((a) => !a.launchId),
      isTask,
    );
    const data = await services.readProjectSources(
      project.tasks,
      project.repository,
      active.flatMap((a) => (a.taskId ? [a.taskId] : [])),
      {
        prNumbers: active.flatMap((a) => (a.prNumber ? [a.prNumber] : [])),
        branches: rows.flatMap((a) =>
          a.branchRepository && a.branch ? [a.branch] : [],
        ),
      },
    );
    const result = {
      ...data,
      prs: lastKnown(data.prs),
      errors: { ...data.errors, ...toolErrors(catalog) },
      assignments,
      kept: projects.kept(),
      agents: rows,
      issues: [],
      projects: [project],
      csrf,
    };
    return snapshot.parse(
      await withUnlistedPRs({ ...result, agents: connect(result, refs) }),
    );
  }
  // Every agent with its task, whatever its project.
  async function linkedAgents(catalog: Catalog) {
    const visible = projects.visible(catalog.sources.map((d) => d.project));
    const found = await describeAgents(catalog);
    // Read after the wait, because a launch can change its record meanwhile.
    const assignments = visible.flatMap((p) => projects.assignments(p.id));
    const rows = assignedAgents(found, assignments);
    const refs = localReferences(
      rows.filter((a) => !a.launchId),
      isTask,
    );
    const taskIn = (agent: Agent, references: typeof refs) => {
      const ref = references.get(agent.id);
      return agent.taskId ?? (ref && "taskId" in ref ? ref.taskId : undefined);
    };
    const taskOf = (agent: Agent) => taskIn(agent, refs);
    // A reused agent works in a new worktree, so the work in its own one still
    // belongs to the task it started with.
    const reused = new Set(assignments.map((a) => a.existingAgentId));
    const first = assignedAgents(
      found,
      assignments.filter((a) => !a.existingAgentId),
    ).filter((a) => reused.has(a.id));
    const firstRefs = localReferences(
      first.filter((a) => !a.launchId),
      isTask,
    );
    const firstTasks = new Map(first.map((a) => [a.id, taskIn(a, firstRefs)]));
    const workTaskOf = (agent: Agent) =>
      firstTasks.has(agent.id) ? firstTasks.get(agent.id) : taskOf(agent);
    return { visible, assignments, rows, refs, taskOf, workTaskOf };
  }
  async function overview(catalog: Catalog): Promise<Snapshot> {
    const sources = catalog.sources.map((d) => d.project);
    const { visible, assignments, rows, refs, taskOf, workTaskOf } =
      await linkedAgents(catalog);
    const requests = projects.publications();
    const references = [...refs.values()];
    const priority: string[] = [];
    const other: string[] = [];
    for (const agent of rows) {
      const id = taskOf(agent);
      if (!id) continue;
      if (agent.unread || agent.launchId) priority.push(id);
      else other.push(id);
    }
    const reading = services.readSources(
      [...priority, ...other],
      {
        prNumbers: rows.flatMap((a) => (a.prNumber ? [a.prNumber] : [])),
        prUrls: references.flatMap((r) => ("prUrl" in r ? [r.prUrl] : [])),
        branches: rows.flatMap((a) =>
          a.branchRepository && a.branch ? [a.branch] : [],
        ),
      },
      visible,
    );
    const [data, { unsent, sent }] = await Promise.all([
      reading,
      readWork(services, projects, catalog, rows, workTaskOf),
    ]);
    const wanted = new Map(
      rows.flatMap((a) =>
        a.prNumber && a.prRepository
          ? [[a.prRepository + "#" + a.prNumber, a] as const]
          : [],
      ),
    );
    const have = new Set(
      data.prs.map((p) => repositoryOf(p.url) + "#" + p.number),
    );
    const fetched = await Promise.all(
      [...wanted.values()]
        .filter(
          (a) => !have.has(a.prRepository!.toLowerCase() + "#" + a.prNumber),
        )
        .map((a) =>
          services.readOpenPR(a.prRepository!, a.prNumber!).catch(() => {
            data.errors.github ??=
              "Some pull requests assigned to agents could not be loaded.";
          }),
        ),
    );
    const current = [...fetched.filter((p): p is PR => !!p), ...data.prs];
    pulls.remember(current);
    overviewed = new Set(current.map((p) => p.url.toLowerCase()));
    const prs = pulls.complete(current);
    const connected = connect(
      { ...data, prs, agents: rows, sources },
      refs,
    ).map((a) => ({ ...a, unsent: unsent.get(a.id) }));
    const publications = requests.filter((p) => {
      const agent = rows.find((a) => a.id === p.agentId);
      if (!agent) return false;
      if (!sent.has(agent.id) || agent.updatedAt === p.previousUpdate)
        return true;
      // Later work of this agent is not the work of this request.
      projects.savePublication({ ...p, done: true });
      return false;
    });
    // Not only the visible projects, because a tool that is down hides some.
    const work = {
      agents: rows,
      assignments: projects.allAssignments(),
      projects: projects.list(),
      errors: toolErrors(catalog),
    };
    for (const pr of current) {
      const solved = solvedFix(pr, work);
      if (solved) projects.confirm({ ...solved, done: true });
    }
    const result = await withUnlistedPRs({
      ...data,
      prs,
      assignments,
      plans: { paused: plans.paused(), list: plans.list() },
      kept: projects.kept(),
      publications,
      fixes: fixesOf(prs, work),
      agents: connected,
      sources,
      projects: visible,
      errors: { ...data.errors, ...toolErrors(catalog), backup: backupError },
      csrf,
      activity: visibleActivity(activity.list(), connected),
    });
    return snapshot.parse(result);
  }
  // The checkout where a run from outside a project starts.
  async function placeRun(
    catalog: Catalog,
    orchestrator: OrchestratorId,
    taskId?: string,
  ) {
    const failure = (status: number, error: string) => ({ status, error });
    const visible = projects.visible(catalog.sources.map((d) => d.project));
    const bound = taskId
      ? await boundProjects(
          services,
          // A tool that does not answer hides the projects only it knows.
          catalog.errors.length ? projects.list() : visible,
          taskId,
        )
      : [];
    if (!bound)
      return failure(
        502,
        "Could not check which project this task belongs to. Retry, or start it from its project.",
      );
    if (taskId && issueRepository(taskId) && !bound.length)
      return failure(409, "Link this repository as a project first.");
    if (new Set(bound.map((p) => p.sourceId)).size > 1)
      return failure(
        409,
        "This task belongs to several bound projects. Start it from a project.",
      );
    if (bound.some((p) => !visible.some((v) => v.id === p.id)))
      return failure(502, toolErrors(catalog)[catalog.errors[0]]!);
    const checkouts = catalog.sources.filter((d) =>
      bound.length ? d.project.id === bound[0].sourceId : d.project.canStart,
    );
    const current =
      checkouts.find((d) => d.handles[orchestrator]) ?? checkouts[0];
    return current
      ? { current, bound }
      : failure(403, "Enable the current repository in Settings first.");
  }
  const notify = (to: Subscription, message: Message) =>
    services.sendPush(to, message, devices.pushKeys(), publicOrigin!);
  let backupError: string | undefined;
  function keepCopy() {
    if (!services.dbPath) return;
    try {
      backUpDaily(services.dbPath);
      backupError = undefined;
    } catch {
      backupError =
        "Today's copy could not be made. Check the free disk space and ~/.ducky/backups.";
    }
  }
  async function observe() {
    keepCopy();
    // First, so that what it starts or stops is in this refresh. A source that
    // fails below must not hold it back either.
    await planner
      .tick()
      .catch(() =>
        process.stderr.write("Ducky could not check the planned agents.\n"),
      );
    const data = await overview(await directory());
    const { seen, found } = await compare(
      activity.seen(),
      data,
      services.readPRState,
    );
    activity.save(seen, found);
    if (!publicOrigin) return;
    await Promise.all(
      devices.subscriptions().map(async ({ deviceId, to, choices }) => {
        const message = messageFor(found, choices);
        if (!message) return;
        try {
          if (!(await notify(to, message))) devices.unsubscribe(deviceId);
        } catch {
          process.stderr.write("A notification could not be sent.\n");
        }
      }),
    );
  }
  let writing = false;
  const directory = () =>
    discover(services.orchestrators, projects.enabled, projects.adoptPaths);
  const planner = createPlanner(
    services,
    projects,
    plans,
    directory,
    projectSnapshot,
  );
  // Checks that overlap share one answer. Each reads every worktree.
  let checking: Promise<WorktreeList> | undefined;
  const checkWorktrees = () =>
    (checking ??= listWorktrees(services, projects, directory).finally(() => {
      checking = undefined;
    }));
  const serve = async (
    req: IncomingMessage,
    res: ServerResponse,
    remote?: string,
  ) => {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
    );
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    const json = (code: number, value: unknown) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const unlisted = (catalog: Catalog) =>
      catalog.errors.length
        ? json(502, { error: toolErrors(catalog)[catalog.errors[0]] })
        : json(404, { error: "This agent is no longer available." });
    let tool: OrchestratorId | undefined;
    let tracker: Tracker | undefined;
    let sent: (() => void) | undefined;
    const origin = remote ?? "http://127.0.0.1:" + req.socket.localPort;
    const { host } = new URL(origin);
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== origin) ||
      (req.headers["sec-fetch-site"] === "cross-site" &&
        req.headers["sec-fetch-mode"] !== "navigate")
    )
      return json(403, { error: "Open Ducky at " + origin + "." });
    try {
      const url = new URL(req.url ?? "/", origin);
      const pairing = !!remote && url.pathname === "/api/pair";
      let deviceId: string | undefined;
      if (remote && url.pathname.startsWith("/api/") && !pairing) {
        const token = deviceToken(req);
        deviceId = token && devices.find(token);
        if (!token || !deviceId)
          return json(401, { error: "Pair this device first." });
        if (url.pathname.startsWith("/api/devices"))
          return json(403, { error: "Manage devices on your Mac." });
        if (url.pathname === "/api/worktrees/remove")
          return json(403, { error: "Remove worktrees on your Mac." });
        if (url.pathname === "/api/snapshot") rememberDevice(res, token);
      }
      if (
        req.method === "POST" &&
        [
          ...(remote
            ? ["/api/pair", "/api/notifications"]
            : [
                "/api/devices/key",
                "/api/devices/remove",
                "/api/worktrees/remove",
              ]),
          "/api/action",
          "/api/selection",
          "/api/projects",
          "/api/launch",
          "/api/plans",
          "/api/publish",
          "/api/accounts",
          "/api/kept",
          "/api/quiet",
          "/api/update",
        ].includes(url.pathname)
      ) {
        if (
          req.headers.origin !== origin ||
          (!pairing && req.headers["x-ducky-token"] !== csrf)
        )
          return json(403, { error: "Refresh the dashboard and try again." });
        if (req.headers["content-type"]?.split(";")[0] !== "application/json")
          return json(415, { error: "Expected JSON." });
        let body = "";
        req.setEncoding("utf8");
        for await (const part of req) {
          body += part;
          if (body.length > 32768)
            return json(413, { error: "Shorten the instruction." });
        }
        let value: unknown;
        try {
          value = JSON.parse(body);
        } catch {
          return json(400, { error: "Invalid JSON." });
        }
        if (url.pathname === "/api/update") {
          const parsed = updateRequest.safeParse(value);
          if (!parsed.success || !services.updates)
            return json(400, { error: "Choose an offered version." });
          const problem = await services.updates.begin(parsed.data);
          return problem
            ? json(409, { error: problem })
            : json(200, { ok: true });
        }
        if (services.updates) {
          sent = services.updates.hold();
          if (!sent)
            return json(409, {
              error:
                "Ducky is restarting for an update. Try again in a minute.",
            });
        }
        if (pairing) {
          const parsed = z.object({ key: z.string().max(64) }).safeParse(value);
          const token =
            parsed.success &&
            devices.pair(
              parsed.data.key,
              deviceName(req.headers["user-agent"]),
            );
          if (!token)
            return json(403, {
              error:
                "This key is wrong or expired. Create a new one on your Mac.",
            });
          rememberDevice(res, token);
          return json(200, { ok: true });
        }
        if (url.pathname === "/api/notifications" && deviceId) {
          const parsed = z
            .strictObject({ subscription, choices: notificationChoices })
            .nullable()
            .safeParse(value);
          if (!parsed.success)
            return json(400, {
              error: "This browser's notifications are not supported.",
            });
          if (!parsed.data) {
            devices.unsubscribe(deviceId);
            return json(200, { ok: true });
          }
          const { subscription: to, choices } = parsed.data;
          const known = devices
            .subscriptions()
            .some((s) => s.deviceId === deviceId);
          if (
            !known &&
            !(await notify(to, {
              title: "Notifications are on",
              body: "Ducky will tell you here when something needs you.",
              path: "/#settings",
            }).catch(() => false))
          )
            return json(502, {
              error:
                "The notification service did not accept this device. Try again.",
            });
          devices.subscribe(deviceId, to, choices);
          return json(200, { ok: true });
        }
        if (url.pathname === "/api/devices/key") {
          if (!publicOrigin)
            return json(409, { error: "Remote access is off." });
          return json(200, devices.offer());
        }
        if (url.pathname === "/api/devices/remove") {
          const parsed = z.object({ id: z.uuid() }).safeParse(value);
          if (!parsed.success)
            return json(400, { error: "Choose a paired device." });
          devices.remove(parsed.data.id);
          return json(200, { ok: true });
        }
        if (url.pathname === "/api/worktrees/remove") {
          const parsed = worktreeRemoval.safeParse(value);
          if (!parsed.success)
            return json(400, { error: "Choose a worktree from the list." });
          const result = await removeWorktree(
            services,
            projects,
            directory,
            parsed.data,
          );
          return json(result.status, result.body);
        }
        if (url.pathname === "/api/launch") {
          const result = await launch(
            services,
            projects,
            await directory(),
            directory,
            projectSnapshot,
            value,
          );
          return json(result.status, result.body);
        }
        if (url.pathname === "/api/plans") {
          const parsed = planRequest.safeParse(value);
          if (!parsed.success)
            return json(400, { error: "Check the plan and its condition." });
          const { status, body } = await planner.handle(parsed.data);
          return json(status, body);
        }
        if (url.pathname === "/api/publish") {
          const result = await publish(
            services,
            projects,
            async () => {
              const catalog = await directory();
              return { catalog, ...(await linkedAgents(catalog)) };
            },
            value,
          );
          return json(result.status, result.body);
        }
        if (url.pathname === "/api/accounts") {
          const parsed = accountDefault.safeParse(value);
          if (!parsed.success)
            return json(400, { error: "Choose an account." });
          const { sourceId, orchestrator: id, provider, account } = parsed.data;
          if (!projects.enabled().has(sourceId))
            return json(403, { error: "Enable this project first." });
          const orchestrator = services.orchestrators.find((o) => o.id === id);
          if (!orchestrator)
            return json(400, { error: "Choose a configured orchestrator." });
          if (account) {
            const accounts = await readAccounts(orchestrator, provider);
            if (!Array.isArray(accounts))
              return json(accounts.status, accounts.body);
            if (!accounts.some((a) => a.id === account && a.usable))
              return json(409, {
                error: "This account was removed or signed out.",
              });
          }
          projects.preferAccount(parsed.data);
          return json(200, { ok: true });
        }
        if (url.pathname === "/api/kept") {
          const parsed = keptRequest.safeParse(value);
          if (!parsed.success)
            return json(400, { error: "Check the task and the agent." });
          const { agentId } = parsed.data;
          if (agentId) {
            const catalog = await directory();
            const agents = await describeAgents(catalog);
            if (!agents.some((a) => a.id === agentId)) return unlisted(catalog);
          }
          projects.keep(parsed.data);
          return json(200, { ok: true });
        }
        if (url.pathname === "/api/quiet") {
          const parsed = quietRequest.safeParse(value);
          if (!parsed.success)
            return json(400, {
              error: "Refresh the dashboard, then choose the pull request.",
            });
          pulls.hide(parsed.data.url, parsed.data.updatedAt);
          return json(200, { ok: true });
        }
        if (url.pathname !== "/api/action") {
          if (writing)
            return json(409, {
              error: "Wait for the current project update to finish.",
            });
          writing = true;
          try {
            if (url.pathname === "/api/selection") {
              const parsed = selection.safeParse(value);
              if (!parsed.success)
                return json(400, { error: "Choose valid projects." });
              const { ids, listed } = parsed.data;
              const known = (await directory()).sources.map(
                (d) => d.project.id,
              );
              if (ids.some((id) => !known.includes(id)))
                return json(400, { error: "Refresh the list of projects." });
              projects.select(ids, listed);
              return json(200, { ok: true });
            }
            const parsed = projectRequest.safeParse(value);
            if (!parsed.success)
              return json(400, {
                error:
                  "Choose an existing workspace or enter a workspace name.",
              });
            tracker = parsed.data.tasks.tracker;
            const { status, body } = await bindProject(
              services,
              projects,
              directory,
              parsed.data,
            );
            return json(status, body);
          } finally {
            writing = false;
          }
        }
        const request = action.safeParse(value);
        if (!request.success)
          return json(400, { error: "Invalid agent or instruction." });
        const catalog = await directory();
        if (request.data.type === "start") {
          const run = request.data;
          tool = run.orchestrator;
          const place = await placeRun(catalog, tool, run.taskId);
          if ("error" in place)
            return json(place.status, { error: place.error });
          const { current, bound } = place;
          if (profiles.find((p) => p.id === run.profile)?.requiresPR)
            return json(400, {
              error: "Select a linked pull request from a project task.",
            });
          if (
            (!run.taskId || run.profile === "custom") &&
            !run.instructions.trim()
          )
            return json(400, { error: "Enter instructions." });
          if (run.prompt !== globalPrompt(run))
            return json(409, { error: "Review the updated prompt." });
          const digest = createHash("sha256")
            .update(JSON.stringify(run))
            .digest("hex");
          const replay = (previous: ReturnType<typeof projects.globalRun>) => {
            if (previous?.digest !== digest)
              return json(409, { error: "This launch ID was already used." });
            if (!previous.agentId)
              return json(409, {
                error: `Launch unconfirmed. Check ${orchestratorNames[run.orchestrator]} before starting another run.`,
              });
            return json(200, { id: previous.agentId });
          };
          const previous = projects.globalRun(run.requestId);
          if (previous) return replay(previous);
          const orchestrator = services.orchestrators.find(
            (o) => o.id === run.orchestrator,
          );
          const source = sourceRef(current, run.orchestrator);
          if (!orchestrator || !source)
            return json(409, {
              error: unknownProject(run.orchestrator, catalog),
            });
          if (run.sourceId && run.sourceId !== current.project.id)
            return json(409, {
              error:
                "This task now belongs to another project. Check the account, then start again.",
            });
          const account = await chooseAccount(
            orchestrator,
            projects,
            current.project.id,
            run,
          );
          if (typeof account !== "string")
            return json(account.status, account.body);
          const problem = await validateModel(orchestrator, run, account);
          if (problem) return json(problem.status, problem.body);
          if (!projects.enabled().has(current.project.id))
            return json(403, { error: "Project disabled." });
          const base = bound.length
            ? await defaultBranch(current.project.id)
            : "origin/develop";
          if (!base)
            return json(409, {
              error: "Set origin/HEAD before launching a worktree.",
            });
          if (!projects.reserveGlobal(run.requestId, digest, run.taskId))
            return replay(projects.globalRun(run.requestId));
          const record: Assignment | undefined = bound.length
            ? {
                requestId: run.requestId,
                projectId: bound[0].id,
                taskId: run.taskId,
                profile: run.profile,
                orchestrator: run.orchestrator,
                provider: run.provider,
                model: run.model,
                reasoning: run.reasoning,
                createdAt: new Date().toISOString(),
                status: "uncertain",
              }
            : undefined;
          if (record) projects.reserve(record, digest);
          const { account: used, ...launched } = await orchestrator
            .launch(source, base, "ducky/global-" + run.requestId, {
              ...run,
              account,
            })
            .catch((error) => {
              if (error instanceof NotStarted) projects.release(run.requestId);
              throw error;
            });
          const { agentId } = launched;
          projects.confirmGlobal(run.requestId, agentId);
          if (record)
            projects.confirm({ ...record, ...launched, status: "started" });
          projects.rememberAccount(agentId, used);
          return json(200, {
            id: agentId,
            accountChanged: used !== account || undefined,
          });
        }
        const { type, id } = request.data;
        const target = (await describeAgents(catalog)).find((a) => a.id === id);
        if (!target) return unlisted(catalog);
        tool = target.orchestrator;
        const act = services.orchestrators.find((o) => o.id === tool)?.[type];
        if (!act)
          return json(409, {
            error: `${orchestratorNames[tool]} does not support ${type === "stop" ? "stopping" : "opening"} an agent from Ducky.`,
          });
        await act(target);
        return json(200, { id });
      }
      if (req.method !== "GET")
        return json(405, { error: "Method not allowed." });
      if (url.pathname === "/api/update")
        return json(200, (await services.updates?.status()) ?? null);
      if (url.pathname === "/api/worktrees")
        return json(200, await checkWorktrees());
      if (url.pathname === "/api/devices")
        return json(200, { origin: publicOrigin, devices: devices.list() });
      if (url.pathname === "/api/notifications" && deviceId)
        return json(200, {
          key: devices.pushKeys().publicKey,
          choices: devices.subscriptions().find((s) => s.deviceId === deviceId)
            ?.choices,
        });
      if (url.pathname === "/api/changes") {
        const id = url.searchParams.get("id");
        const file = url.searchParams.get("file");
        const agent = (await describeAgents(await directory())).find(
          (a) => a.id === id,
        );
        if (!agent?.cwd)
          return json(404, { error: "This agent is no longer available." });
        const cwd = expandHome(agent.cwd);
        const changes = await (
          file ? readPatch(cwd, file) : readChanges(cwd)
        ).catch(() => null);
        if (changes === null)
          return json(502, {
            error: "Git could not read this agent's checkout.",
          });
        return changes
          ? json(200, changes)
          : json(404, { error: "This file has no changes any more." });
      }
      if (url.pathname === "/api/models") {
        const choice = provider.safeParse(url.searchParams.get("provider"));
        if (!choice.success)
          return json(400, { error: "Choose Claude Code or Codex." });
        const wanted = orchestratorId.safeParse(
          url.searchParams.get("orchestrator"),
        );
        const orchestrator = services.orchestrators.find(
          (o) => o.id === wanted.data,
        );
        if (!orchestrator)
          return json(400, { error: "Choose a configured orchestrator." });
        const { data: account } = accountId
          .optional()
          .safeParse(url.searchParams.get("account") ?? undefined);
        return json(200, await orchestrator.models(choice.data, account));
      }
      if (url.pathname === "/api/accounts") {
        const params = Object.fromEntries(url.searchParams);
        const choice = provider.safeParse(params.provider);
        const orchestrator = services.orchestrators.find(
          (o) => o.id === params.orchestrator,
        );
        if (!choice.success || !orchestrator)
          return json(400, { error: "Choose a tool and a provider." });
        // `project` is a checkout. `run` is the task of a run, or empty.
        let sourceId: string | undefined = params.project;
        if (params.run !== undefined) {
          const place = await placeRun(
            await directory(),
            orchestrator.id,
            params.run || undefined,
          );
          if ("error" in place)
            return json(place.status, { error: place.error });
          sourceId = place.current.project.id;
        }
        const accounts = await readAccounts(orchestrator, choice.data);
        if (!Array.isArray(accounts))
          return json(accounts.status, accounts.body);
        return json(200, {
          accounts,
          sourceId,
          preferred:
            sourceId &&
            projects.preferredAccount(sourceId, {
              orchestrator: orchestrator.id,
              provider: choice.data,
            }),
        });
      }
      if (url.pathname === "/api/asana-projects") {
        const q = url.searchParams.get("q")?.trim() ?? "";
        if (q.length > 512 || q.includes("\0"))
          return json(400, { error: "Enter a project name, Asana URL or ID." });
        return json(200, { projects: await services.searchAsanaProjects(q) });
      }
      const detail = url.pathname.match(
        /^\/api\/projects\/([0-9a-f-]+)(?:\/tasks\/([^/]+)|\/(worktree|start|commenter|author))?$/,
      );
      const taskId = detail?.[2] && taskFromPath(detail[2]);
      if (detail?.[2] && !taskId)
        return json(404, { error: "Open the task from its project." });
      const wanted = z
        .object({
          pr: z.coerce.number().int().positive(),
          orchestrator: orchestratorId.optional(),
        })
        .safeParse(Object.fromEntries(url.searchParams));
      if (detail?.[3] === "worktree" && !wanted.data?.orchestrator)
        return json(400, {
          error: "Choose a pull request and an orchestrator.",
        });
      if (detail?.[3] === "author" && !wanted.success)
        return json(400, { error: "Choose a pull request." });
      if (url.pathname === "/api/snapshot" || detail) {
        const catalog = await directory();
        if (detail) {
          const visible = projects.visible(
            catalog.sources.map((d) => d.project),
          );
          const project = visible.find((p) => p.id === detail[1]);
          if (!project)
            return catalog.errors.length
              ? json(502, { error: toolErrors(catalog)[catalog.errors[0]] })
              : json(404, {
                  error:
                    "This project is disabled or its workspace is no longer available.",
                });
          if (detail[3] === "start") {
            const start = await startCommit(project.sourceId);
            return start
              ? json(200, comparisonStart.parse(start))
              : json(409, {
                  error: "Set origin/HEAD before launching a worktree.",
                });
          }
          if (detail[3] === "commenter") {
            const commenter = await services
              .readCommenter(project.repository)
              .catch(() => null);
            return commenter
              ? json(200, commenter)
              : json(502, { error: unreadCommenter });
          }
          if (detail[3] && wanted.success) {
            const pr = await services.readOpenPR(
              project.repository,
              wanted.data.pr,
            );
            if (!pr)
              return json(404, { error: "This pull request is not open." });
            const { orchestrator } = wanted.data;
            if (detail[3] === "author" || !orchestrator)
              return json(
                200,
                authorOffer.parse(
                  await findAuthor(services, projects, project, catalog, pr),
                ),
              );
            return json(
              200,
              worktreeOffer.parse(
                await findWorktree(
                  catalog,
                  project.sourceId,
                  pr,
                  orchestrator,
                  projects.allAssignments(),
                  projects.publications(),
                ),
              ),
            );
          }
          if (taskId) {
            const result = await context(services, project, taskId);
            return "error" in result
              ? json(result.status, { error: result.error })
              : json(200, {
                  ...result.detail,
                  prs: lastKnown(result.detail.prs),
                });
          }
          return json(200, await projectSnapshot(project, catalog));
        }
        return json(200, await overview(catalog));
      }
      if (url.pathname === "/api/trace") {
        const id = url.searchParams.get("id");
        if (!id || id.length > 512)
          return json(400, { error: "Invalid issue ID." });
        try {
          return json(200, { trace: await services.readTrace(id) });
        } catch {
          return json(502, {
            error: "Issue details unavailable. Refresh Android vitals.",
          });
        }
      }
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      const type = contentTypes.get(extname(path));
      if (type && /^\/(?:assets\/)?[a-zA-Z0-9._-]+$/.test(path)) {
        const content = await readFile(
          new URL("../dist" + path, import.meta.url),
        ).catch(() => null);
        if (content) {
          res.writeHead(200, { "Content-Type": type });
          return res.end(content);
        }
      }
      json(404, { error: "Not found." });
    } catch (error) {
      if (error instanceof InvalidAsanaQuery)
        return json(400, {
          error: "Enter a project name or a valid Asana project or task link.",
        });
      if (error instanceof UnknownAsanaSource)
        return json(404, {
          error:
            "This Asana project or task could not be found in your workspace.",
        });
      if (error instanceof IssueProblem)
        return json(error.status, { error: error.message });
      if (error instanceof NotStarted)
        return json(409, { error: error.message });
      if (error instanceof RestrictedTask)
        return json(403, { error: error.message });
      const name = tool ? orchestratorNames[tool] : "the agent tool";
      if (tracker)
        return json(502, {
          error: `Could not bind the project. Check ${trackerNames[tracker]} and the workspace list in ${name} before retrying.`,
        });
      json(502, {
        error:
          req.method === "POST"
            ? `No confirmation from ${name}. Check the agent before retrying.`
            : "Refresh the dashboard to retry.",
      });
    } finally {
      sent?.();
    }
  };
  const remote = publicOrigin
    ? createServer((req, res) => serve(req, res, publicOrigin))
    : undefined;
  const local = createServer((req, res) => serve(req, res)).once(
    "close",
    () => {
      remote?.close();
      clearTimeout(timer);
      projects.close();
      devices.close();
      activity.close();
      plans.close();
      pulls.close();
    },
  );
  let timer: NodeJS.Timeout | undefined;
  // Runs without an open page, so that a phone hears about changes.
  function watch(seconds = 60) {
    timer = setTimeout(async () => {
      await observe().catch(() =>
        process.stderr.write("Ducky could not check for changes.\n"),
      );
      if (local.listening) watch(seconds);
    }, seconds * 1000);
  }
  return { local, remote, observe, watch };
}
