import { Dialog } from "@base-ui/react/dialog";
import { QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Command,
  Moon,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sun,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { type Agent } from "../shared/schema/agents.ts";
import { type KeptRequest } from "../shared/schema/comparisons.ts";
import { assignment } from "../shared/schema/launch.ts";
import {
  type Condition,
  type Plan,
  type PlanRequest,
} from "../shared/schema/plans.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { publication, type PublishRequest } from "../shared/schema/publish.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Action } from "../shared/schema/runs.ts";
import { snapshot, type Snapshot } from "../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { type Launch } from "./components/AgentActions.tsx";
import { OpenAgent } from "./components/AgentLink.tsx";
import { Agents } from "./components/Agents.tsx";
import { Away } from "./components/Away.tsx";
import { PlanDetails, PlannedAgents } from "./components/Plans.tsx";
import { LatestUpdates } from "./components/LatestUpdates.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { Busy } from "./components/TaskState.tsx";
import { Empty, Section, Status } from "./components/ui.tsx";
import { ConfirmUpdate, Version } from "./components/Version.tsx";
import { useFilter } from "./components/useFilter.tsx";
import { missed, useAway } from "./lib/away.ts";
import {
  Unpaired,
  Unreachable,
  demoMode,
  remote,
  save,
} from "./lib/connection.ts";
import {
  demo,
  demoSnapshot,
  simulate,
  simulateFix,
  simulateCondition,
  simulateHide,
  simulateKept,
  simulateLaunch,
  simulatePlan,
  simulatePublish,
} from "./lib/demo.ts";
import { sources } from "./lib/labels.ts";
import {
  openFromHash,
  pageFromHash,
  projectHash,
  projectRoute,
  type Overlay,
  type Page,
} from "./lib/navigation.ts";
import { planItem } from "../shared/plans.ts";
import { useUpdate } from "./lib/update.ts";
import { useWorktrees } from "./lib/worktrees.ts";
import {
  agentEntry,
  busyTasks,
  approvedFilter,
  inProject,
  isApproved,
  issueEntry,
  key,
  planEntry,
  prEntry,
  projectFor,
  queue,
  taskEntry,
  type Entry,
} from "./lib/work.ts";
import { Attention, Board } from "./pages/Attention.tsx";
import { Offline, PairDevice } from "./pages/Pairing.tsx";
import { ProjectDetail } from "./pages/ProjectDetail.tsx";
import { Projects } from "./pages/Projects.tsx";
import { PullRequests, Pulls } from "./pages/PullRequests.tsx";
import { Issues } from "./pages/Issues.tsx";
import { MyTasks } from "./pages/MyTasks.tsx";
import { Settings } from "./pages/Settings.tsx";
import { ConfirmRemoval, Worktrees } from "./pages/Worktrees.tsx";
import { Compare } from "./panels/Compare.tsx";
import { ConfirmPublish } from "./panels/ConfirmPublish.tsx";
import { Details } from "./panels/Details.tsx";
import { NewAgent } from "./panels/NewAgent.tsx";
import { NewComparison, type Launched } from "./panels/NewComparison.tsx";
import { SearchPanel } from "./panels/SearchPanel.tsx";
import { TaskPanel, useTask } from "./panels/TaskPanel.tsx";

export const client = new QueryClient();

const empty: Snapshot = {
  agents: [],
  prs: [],
  tasks: [],
  issues: [],
  errors: {},
};

const entriesOf = ({ agents, tasks, prs, issues, plans }: Snapshot) => [
  ...agents.map(agentEntry),
  ...tasks.map(taskEntry),
  ...prs.map(prEntry),
  ...issues.map(issueEntry),
  ...(plans?.list ?? []).map(planEntry),
];

const find = (data: Snapshot, item: string) =>
  entriesOf(data).find((entry) => key(entry) === item);

const accountWarning = (tool: OrchestratorId) =>
  `. Ducky cannot confirm its account, because the account changed or could not be checked in ${orchestratorNames[tool]}`;

export function App() {
  const [light, setLight] = useState(localStorage.getItem("theme") === "light");
  const [page, setPage] = useState(pageFromHash);
  const [projectId, setProjectId] = useState(projectRoute().projectId);
  const [taskId, setTaskId] = useState(projectRoute().taskId);
  useEffect(() => {
    function back() {
      const route = projectRoute();
      setPage(pageFromHash());
      setProjectId(route.projectId);
      setTaskId(route.taskId);
      setOverlay(undefined);
      setWanted(openFromHash());
      setQuery("");
    }
    // The service worker cannot change the address of an open page.
    const tapped = (event: MessageEvent) => {
      if (typeof event.data?.hash === "string") location.hash = event.data.hash;
    };
    const worker = navigator.serviceWorker;
    window.addEventListener("hashchange", back);
    worker?.addEventListener("message", tapped);
    worker?.startMessages();
    return () => {
      window.removeEventListener("hashchange", back);
      worker?.removeEventListener("message", tapped);
    };
  }, []);
  const [wanted, setWanted] = useState(openFromHash);
  const { away, dismiss } = useAway(demoMode);
  const [collapsed, setCollapsed] = useState(false);
  const [rail, setRail] = useState(innerWidth >= 1220);
  const [overlay, setOverlay] = useState<Overlay>();
  const [example, setExample] = useState(demo);
  const [notice, setNotice] = useState("");
  const { query, setQuery, matches, input } = useFilter();
  const live = useQuery<Snapshot>({
    queryKey: ["snapshot"],
    enabled: !demoMode,
    retry: false,
    refetchInterval: (query) =>
      query.state.error instanceof Unreachable ? 5000 : 15000,
    // Report a lost network instead of pausing on old data.
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const r = await fetch("/api/snapshot", { signal }).catch((error) => {
        throw signal.aborted ? error : new Unreachable();
      });
      if (r.status === 401) throw new Unpaired();
      if (r.status === 503) throw new Unreachable();
      if (!r.ok) throw new Error();
      return snapshot.parse(await r.json());
    },
  });
  const data = demoMode ? demoSnapshot(example) : (live.data ?? empty);
  const worktrees = useWorktrees(
    demoMode,
    page === "Worktrees",
    data,
    setNotice,
  );
  const update = useUpdate(demoMode, data.csrf, setNotice, worktrees.removing);
  const updating = update.status?.run?.active;
  const project = data.projects?.find((p) => p.id === projectId);
  const launchProject =
    overlay?.kind === "launch" ? overlay.project : undefined;
  const detail = useQuery({
    queryKey: ["project", projectId],
    enabled: !!project && !demoMode,
    retry: false,
    refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      const r = await fetch(
        "/api/projects/" + encodeURIComponent(project!.id),
        { signal },
      );
      if (!r.ok) throw new Error("Cannot load this project.");
      return snapshot.parse(await r.json());
    },
  });
  const listed = projectId
    ? project
      ? demoMode
        ? demoSnapshot(example, project)
        : detail.isError
          ? empty
          : (detail.data ?? empty)
      : empty
    : data;
  // Only the overview knows every agent of a worktree or a pull request.
  const projectData: Snapshot = {
    ...listed,
    publications: data.publications,
    fixes: data.fixes,
    agents: listed.agents.map((a) => ({
      ...a,
      unsent: data.agents.find((b) => b.id === a.id)?.unsent,
    })),
  };
  const projectTasks = projectData.tasks.filter((t) => !t.linkedOnly);
  const task = projectTasks.find((t) => t.id === taskId);
  // Only a task of the project on screen has an address there.
  const isHere = (id?: string) =>
    !!project && projectTasks.some((t) => t.id === id);
  const taskInfo = useTask(project, task?.id, demoMode);
  const unchecked = taskInfo.isError || taskInfo.data?.partial;
  const checked = unchecked
    ? {
        ...projectData,
        errors: {
          github: "Some linked pull requests could not be checked.",
          ...projectData.errors,
        },
      }
    : projectData;
  const context = taskInfo.data
    ? {
        ...checked,
        tasks: projectData.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                prUrls: taskInfo.data.prs.map((p) => p.url.toLowerCase()),
              }
            : t,
        ),
        prs: [
          ...taskInfo.data.prs,
          ...projectData.prs.filter(
            (p) => !taskInfo.data.prs.some((x) => x.number === p.number),
          ),
        ],
      }
    : checked;
  // A stack can lead from a project to a pull request that only the overview has.
  // Every project knows the plans, so their panel is the same everywhere.
  const isElsewhere = (entry: Entry) =>
    entry.kind !== "Plan" &&
    !!projectId &&
    !find(context, key(entry)) &&
    !!find(data, key(entry));
  const checkout = data.sources?.find((p) => p.enabled && p.canStart);
  const toolsFor = (sourceId?: string) =>
    data.sources?.find((p) => p.id === sourceId)?.orchestrators ?? [];
  const canStart = !projectId && !!checkout;
  const configured = data.sources?.some((p) => p.enabled);
  const config = {
    data,
    simulate: demoMode ? setExample : undefined,
    saved: async (project?: DuckyProject) => {
      if (!demoMode) {
        await client.cancelQueries({ queryKey: ["snapshot"] });
        await live.refetch();
        client.removeQueries({ queryKey: ["project"] });
      }
      go("Projects", project?.id);
      setNotice(project ? "Project linked" : "Selection saved");
    },
  };
  // The panel that a form was opened from.
  const origin =
    overlay?.kind === "launch"
      ? (overlay.from ?? overlay.source)
      : overlay?.kind === "publish"
        ? overlay.source
        : undefined;
  const { agents, tasks, prs, issues, errors } = data;
  const mine = tasks.filter((task) => !task.linkedOnly);
  // A refused launch can mean that the accounts in the form are out of date.
  const refreshAccounts = () =>
    client.invalidateQueries({ queryKey: ["accounts"] });
  const refresh = async () => {
    if (!demoMode) await Promise.all([live.refetch(), detail.refetch()]);
  };
  async function send(value: Launch, project: DuckyProject): Promise<Launched> {
    const { orchestrator } = value;
    if (demoMode) {
      setExample((old) => simulateLaunch(old, project, value));
      if (value.profile === "conflict-fixer")
        setTimeout(() => setExample((old) => simulateFix(old, value)), 4000);
      return { status: "started", orchestrator, accountChanged: false };
    }
    const response = await fetch("/api/launch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ducky-Token": data.csrf ?? "",
      },
      body: JSON.stringify(value),
    });
    const result = await response.json();
    const saved = assignment.safeParse(result.assignment);
    if (saved.success)
      return {
        status: saved.data.status,
        orchestrator,
        accountChanged: result.accountChanged === true,
      };
    // The server refused, so the form must show where the agent can work and
    // who posts now.
    if (response.status === 409) {
      client.invalidateQueries({ queryKey: ["worktree"] });
      client.invalidateQueries({ queryKey: ["author"] });
      client.invalidateQueries({ queryKey: ["commenter"] });
    }
    throw new Error(
      typeof result.error === "string" ? result.error : "Launch unconfirmed.",
    );
  }
  const launchNotice = (
    { status, orchestrator, accountChanged }: Launched,
    sent = "Agent launched",
  ) =>
    status === "started"
      ? (demoMode ? "Demo · " : "") +
        sent +
        (accountChanged ? accountWarning(orchestrator) : "")
      : `Launch ${status}. Check ${orchestratorNames[orchestrator]}.`;
  const launch = useMutation({
    mutationKey: ["launch"],
    retry: false,
    mutationFn: (value: Launch) => send(value, launchProject!),
    onSuccess: (launched, value) => {
      setOverlay(undefined);
      if (isHere(value.taskId)) viewTask(value.taskId);
      setNotice(
        launchNotice(
          launched,
          value.existingAgentId ? "Sent to agent" : undefined,
        ),
      );
    },
    onError: refreshAccounts,
    onSettled: () => void refresh(),
  });
  const keeping = useMutation({
    mutationFn: async (value: KeptRequest) => {
      if (demoMode) setExample((old) => simulateKept(old, value));
      else await save("/api/kept", data.csrf, value);
    },
    // The button waits for the new mark.
    onSettled: refresh,
  });
  const keepFor = (taskId: string) => ({
    mutate: (agentId: string | null) => keeping.mutate({ taskId, agentId }),
    isPending: keeping.isPending,
    error: keeping.error,
  });
  const publishing = useMutation({
    mutationKey: ["publish"],
    retry: false,
    mutationFn: async ({
      agent,
      request,
    }: {
      agent: Agent;
      request: PublishRequest;
    }) => {
      if (demoMode) {
        setExample((old) => simulatePublish(old, agent, request));
        return { status: "started", accountChanged: false };
      }
      const response = await fetch("/api/publish", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Ducky-Token": data.csrf ?? "",
        },
        body: JSON.stringify(request),
      });
      const result = await response.json();
      const saved = publication.safeParse(result.publication);
      if (saved.success)
        return {
          status: saved.data.status,
          accountChanged: result.accountChanged === true,
        };
      throw new Error(
        typeof result.error === "string"
          ? result.error
          : "The request is not confirmed.",
      );
    },
    onSuccess: ({ status, accountChanged }, { agent }) => {
      setOverlay(origin && { kind: "inspect", entry: origin });
      setNotice(
        status === "started"
          ? (demoMode ? "Demo · " : "") +
              "Request sent" +
              (accountChanged ? accountWarning(agent.orchestrator) : "")
          : "Not confirmed. Check the agent in " +
              orchestratorNames[agent.orchestrator] +
              ".",
      );
    },
    onSettled: () => {
      if (!demoMode) {
        live.refetch();
        if (project) detail.refetch();
      }
    },
  });
  const action = useMutation({
    mutationFn: async (a: Action) => {
      if (demoMode) {
        setExample((old) => simulate(old, a));
        return false;
      }
      const r = await fetch("/api/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Ducky-Token": data.csrf || "",
        },
        body: JSON.stringify(a),
      });
      const result = await r.json();
      if (!r.ok || result.error)
        throw new Error(
          typeof result.error === "string" ? result.error : "Action failed",
        );
      return result.accountChanged === true;
    },
    onError: refreshAccounts,
    onSuccess: (accountChanged, a) => {
      if (!demoMode) {
        live.refetch();
        if (project) detail.refetch();
      }
      setOverlay(undefined);
      if (a.type === "start") {
        go("Overview");
      }
      setNotice(
        (demoMode ? "Demo · " : "") +
          {
            start: "Run started",
            stop: "Stop requested",
            open: "Opened",
          }[a.type] +
          (accountChanged && a.type === "start"
            ? accountWarning(a.orchestrator)
            : ""),
      );
    },
  });
  const planning = useMutation({
    mutationFn: async (value: PlanRequest) => {
      if (demoMode) {
        setExample((old) => simulatePlan(old, value));
        return {};
      }
      return save("/api/plans", data.csrf, value);
    },
    onSuccess: (result, value) => {
      const started = assignment.safeParse(result.assignment).data;
      setNotice(
        (demoMode ? "Demo · " : "") +
          (value.type === "create"
            ? value.replaces
              ? "Plan changed"
              : "Agent planned"
            : value.type === "cancel"
              ? "Plan removed"
              : value.type === "pause"
                ? value.paused
                  ? "Planned starts paused"
                  : "Planned starts resumed"
                : started
                  ? launchNotice({
                      ...started,
                      accountChanged: result.accountChanged === true,
                    })
                  : "Agent launched"),
      );
      setOverlay(undefined);
      // The overview lists every plan.
      if (value.type === "create") go("Overview");
    },
    onError: (error) => {
      if (!overlay) setNotice(error.message);
      refreshAccounts();
    },
    onSettled: () => {
      if (!demoMode) {
        live.refetch();
        if (project) detail.refetch();
      }
    },
  });
  const act = (value: PlanRequest) => {
    if (!planning.isPending) planning.mutate(value);
  };
  const opening = useMutation({
    mutationFn: async (agent: Agent) => {
      if (demoMode) return;
      const r = await fetch("/api/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Ducky-Token": data.csrf || "",
        },
        body: JSON.stringify({ type: "open", id: agent.id }),
      });
      const result = await r.json();
      if (!r.ok)
        throw new Error(
          typeof result.error === "string" ? result.error : "Action failed",
        );
    },
    onSuccess: (_, agent) =>
      setNotice(
        (demoMode ? "Demo · " : "") +
          "Opened in " +
          orchestratorNames[agent.orchestrator],
      ),
    onError: (error) => setNotice(error.message),
  });
  async function hideQuiet({ url, updatedAt }: PR) {
    if (demoMode) setExample((old) => simulateHide(old, url));
    else await save("/api/quiet", data.csrf, { url, updatedAt });
    setNotice(
      (demoMode ? "Demo · " : "") +
        "“No activity” is hidden until this pull request changes",
    );
    if (!demoMode)
      await Promise.all([
        live.refetch(),
        project && detail.refetch(),
        client.invalidateQueries({ queryKey: ["task"] }),
      ]);
  }
  function show(o?: Overlay) {
    if (
      !action.isPending &&
      !planning.isPending &&
      !publishing.isPending &&
      !client.isMutating({ mutationKey: ["launch"] })
    ) {
      planning.reset();
      launch.reset();
      keeping.reset();
      publishing.reset();
      action.reset();
      setOverlay(
        o?.kind === "launch"
          ? {
              ...o,
              project:
                project && !(o.source && isElsewhere(o.source))
                  ? project
                  : o.source && projectFor(o.source, data),
            }
          : o,
      );
    }
  }
  function go(p: Page, id?: string) {
    setProjectId(id);
    setTaskId(undefined);
    show();
    setPage(p);
    history.replaceState(
      null,
      "",
      location.pathname +
        location.search +
        (p === "Projects"
          ? id
            ? projectHash(id)
            : "#projects"
          : p === "Settings" || p === "Worktrees"
            ? "#" + p.toLowerCase()
            : ""),
    );
    setQuery("");
    document.querySelector("main")?.scrollTo(0, 0);
  }
  // The project page holds the tasks that the form needs.
  function change(plan: Plan) {
    const project = data.projects?.find((p) => p.id === plan.request.projectId);
    if (!project) return;
    go("Projects", project.id);
    setOverlay({
      kind: "launch",
      profile: plan.request.profile,
      plan,
      project,
    });
  }
  function viewTask(id?: string) {
    if (id === taskId) return;
    const url = projectHash(projectId!, id);
    if (id && !taskId) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
    setTaskId(id);
  }
  function close() {
    if (origin) open(origin);
    else if (overlay) show();
    else viewTask();
  }
  function open(entry: Entry) {
    if (entry.kind === "Task" && isHere(entry.value.id)) {
      show();
      viewTask(entry.value.id);
    } else show({ kind: "inspect", entry });
  }
  const plans = data.plans?.list ?? [];
  const card = (item: string) => {
    const found = find(data, item);
    if (found) return found;
    // The plan became an agent.
    const started = agents.find(
      (a) => a.launchId && planItem(a.launchId) === item,
    );
    return started && agentEntry(started);
  };
  useEffect(() => {
    if (!wanted) return;
    const entry = card(wanted.item);
    // The page may still show what it knew before the notification.
    if (!entry && !demoMode && live.dataUpdatedAt < wanted.at) {
      live.refetch();
      return;
    }
    setWanted(undefined);
    history.replaceState(null, "", location.pathname + location.search);
    if (entry) show({ kind: "inspect", entry });
    else setNotice("This item is no longer open");
  }, [wanted, live.dataUpdatedAt]);
  const news = missed(data.activity ?? [], away);
  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    localStorage.setItem("theme", light ? "light" : "dark");
  }, [light]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!overlay && !taskId && !document.querySelector(".project-form"))
          show({ kind: "search" });
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  useEffect(() => {
    // A longer notice needs more time to read.
    const timeout = setTimeout(
      () => setNotice(""),
      Math.max(3200, notice.length * 80),
    );
    return () => clearTimeout(timeout);
  }, [notice]);
  const attention = queue(data);
  const reviewing = prs.filter(
    (p) =>
      p.reviewRequestedFromMe ||
      p.review === "requested" ||
      p.review === "changes",
  );
  const crashes = issues.filter((i) => i.kind === "crash");
  const anrs = issues.filter((i) => i.kind === "anr");
  const counts: Record<Page, number> = {
    Overview: 0,
    Projects: data.projects?.length ?? 0,
    Settings: 0,
    Attention: attention.length,
    "My tasks": mine.length,
    "Pull requests": prs.length,
    Reviews: reviewing.length,
    Worktrees: 0,
    Crashes: crashes.length,
    ANRs: anrs.length,
  };
  const overview = page === "Overview";
  const active = agents.filter((a) => a.status === "running");
  const filtered = page === "Reviews" ? reviewing : prs;
  const relevant = (
    page === "Crashes" ? crashes : page === "ANRs" ? anrs : issues
  ).filter((i) => matches(i.title + " " + i.version));
  const selected = overlay?.kind === "inspect" ? overlay.entry : undefined;
  const elsewhere = !!selected && isElsewhere(selected);
  const inspect =
    selected &&
    find(elsewhere || selected.kind === "Plan" ? data : context, key(selected));
  const pulls = [
    ...context.prs,
    ...prs.filter((p) => !context.prs.some((x) => x.url === p.url)),
  ];
  const launchElsewhere =
    overlay?.kind === "launch" &&
    !!overlay.source &&
    isElsewhere(overlay.source);
  const updates = Object.keys(errors).length > 0;
  // A restart for an update is expected, and the page shows its progress.
  const { restarting } = update;
  const refreshing =
    live.isFetching ||
    detail.isFetching ||
    (page === "Worktrees" && worktrees.checking);
  const failed = live.isError && !demoMode && !restarting;
  const loading = live.isPending && !demoMode;
  const summaries: [Page, string, number, string][] = [
    ["Attention", "Running", active.length, "running"],
    ["Attention", "Needs you", attention.length, "waiting"],
    [
      "Pull requests",
      "CI failed",
      prs.filter((p) => p.ci === "failed").length,
      "failed",
    ],
    ["Pull requests", "Approved", prs.filter(isApproved).length, "passed"],
  ];
  if (live.error instanceof Unpaired)
    return <PairDevice paired={() => live.refetch()} />;
  const view = (
    <OpenAgent.Provider value={opening.mutate}>
      {remote && !restarting && live.error instanceof Unreachable && (
        <Offline />
      )}
      <div
        className={
          "shell " + (collapsed ? "collapsed " : "") + (rail ? "with-feed" : "")
        }
      >
        <Sidebar
          page={page}
          go={go}
          counts={counts}
          data={data}
          unknown={failed || loading}
        />
        <header>
          <button
            title="Toggle sidebar"
            aria-label="Toggle sidebar"
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft />
          </button>
          <button
            className="search"
            aria-label="Search"
            onClick={() => show({ kind: "search" })}
          >
            <Search />
            <span>Search tasks, agents, PRs…</span>
            <kbd>
              <Command />K
            </kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <Status
              tone={
                demoMode
                  ? "waiting"
                  : failed
                    ? "failed"
                    : loading || updates
                      ? "waiting"
                      : "passed"
              }
            >
              {demoMode
                ? "Demo"
                : failed
                  ? "Offline"
                  : loading
                    ? "Syncing"
                    : updates
                      ? "Partial"
                      : "Live"}
            </Status>
            {(updating || update.status?.offer) && (
              <button className="secondary" onClick={() => go("Settings")}>
                {updating
                  ? "Updating…"
                  : update.status?.run?.step === "failed" &&
                      update.status.run.commit === update.status.offer?.commit
                    ? "Update failed"
                    : "Update available"}
              </button>
            )}
            {!demoMode && (
              <button
                aria-label="Refresh"
                disabled={refreshing}
                onClick={() => {
                  live.refetch();
                  if (project) detail.refetch();
                  if (page === "Worktrees") worktrees.refresh();
                }}
              >
                <RefreshCw className={refreshing ? "animate-spin" : ""} />
              </button>
            )}
            <button
              title={light ? "Dark mode" : "Light mode"}
              aria-label={light ? "Dark mode" : "Light mode"}
              onClick={() => setLight(!light)}
            >
              {light ? <Moon /> : <Sun />}
            </button>
            <button
              className="feed-toggle"
              title="Toggle activity"
              aria-label="Toggle activity"
              onClick={() => setRail(!rail)}
            >
              <PanelRight />
            </button>
            {project && projectTasks.length > 0 && (
              <button
                className="primary"
                onClick={() => show({ kind: "launch", profile: "auto" })}
              >
                <Plus />
                New agent
              </button>
            )}
            {canStart && page !== "Projects" && page !== "Settings" && (
              <button
                className="primary"
                disabled={!demoMode && !data.csrf}
                onClick={() => show({ kind: "start" })}
              >
                <Plus />
                New run
              </button>
            )}
          </div>
        </header>
        <main>
          <div className="heading">
            <h1 className="break-anywhere">{project?.name ?? page}</h1>
            {projectId && (
              <button
                className="secondary shrink-0"
                onClick={() => go("Projects")}
              >
                <ArrowLeft />
                All projects
              </button>
            )}
            {!overview && page !== "Projects" && page !== "Settings" && input}
          </div>
          {failed && (
            <div className="warning" role="alert">
              Cannot refresh Ducky.{" "}
              {live.data
                ? "Showing the last snapshot."
                : "Check your local server."}
              <button onClick={() => live.refetch()}>Retry</button>
            </div>
          )}
          {updates && (
            <details className="warning">
              <summary>
                {Object.keys(errors)
                  .map((k) => sources[k as keyof typeof sources])
                  .join(", ")}{" "}
                · Source notices
              </summary>
              {Object.entries(errors).map(([k, v]) => (
                <p key={k}>
                  {sources[k as keyof typeof sources]} · {v}
                </p>
              ))}
            </details>
          )}
          {loading ? (
            <Empty>Reading local sources…</Empty>
          ) : !failed || live.data ? (
            <>
              {!configured &&
                (overview || page === "Attention") &&
                (!!data.sources?.length || (!errors.paseo && !errors.orca)) && (
                  <button
                    className="panel welcome"
                    onClick={() => go("Settings")}
                  >
                    <Settings2 />
                    <span>
                      <b>Choose projects</b>
                      <small>Include agents and workspaces in Ducky.</small>
                    </span>
                    <ArrowRight className="ml-auto" />
                  </button>
                )}
              {page === "Settings" && (
                <>
                  <Settings
                    {...config}
                    pause={
                      planning.isPending
                        ? undefined
                        : (paused) => act({ type: "pause", paused })
                    }
                  />
                  {update.status && (
                    <Version
                      status={update.status}
                      restarting={update.restarting}
                      ask={(type) => {
                        update.request.reset();
                        show({ kind: "version", type });
                      }}
                    />
                  )}
                </>
              )}
              {page === "Projects" &&
                (!projectId ? (
                  <Projects
                    {...config}
                    settings={() => go("Settings")}
                    open={(id) => go("Projects", id)}
                  />
                ) : !project ? (
                  <Empty>
                    Project unavailable. Check your selection in Settings.
                  </Empty>
                ) : !demoMode && detail.isPending ? (
                  <Empty>Reading project sources…</Empty>
                ) : !demoMode && detail.isError ? (
                  <div role="alert" className="warning">
                    Cannot load this project.{" "}
                    <button onClick={() => detail.refetch()}>Retry</button>
                  </div>
                ) : (
                  <>
                    {Object.entries(context.errors).map(([source, reason]) => (
                      <div key={source} className="warning">
                        {sources[source as keyof typeof sources]} · {reason}
                      </div>
                    ))}
                    <ProjectDetail
                      project={project}
                      data={context}
                      open={open}
                      key={project.id}
                    />
                  </>
                ))}
              {overview && news.length > 0 && (
                <Away
                  list={news}
                  since={away.from!}
                  canOpen={(item) => !!card(item)}
                  open={(item) => open(card(item)!)}
                  dismiss={dismiss}
                />
              )}
              {overview && (
                <div className="summaries">
                  {summaries.map(([p, label, count, tone]) => (
                    <button
                      key={label}
                      onClick={() => {
                        go(p);
                        if (tone === "failed") setQuery("failed");
                        if (tone === "passed") setQuery(approvedFilter);
                      }}
                    >
                      <Status tone={tone}>{label}</Status>
                      <strong>{count}</strong>
                    </button>
                  ))}
                </div>
              )}
              {overview ? (
                <Section
                  title="Needs attention"
                  count={attention.length}
                  go={() => go("Attention")}
                >
                  <Attention
                    data={data}
                    items={attention.slice(0, 4)}
                    open={open}
                  />
                </Section>
              ) : (
                page === "Attention" && (
                  <Board
                    data={data}
                    attention={attention}
                    matches={matches}
                    open={open}
                  />
                )
              )}
              {overview && plans.length > 0 && (
                <PlannedAgents
                  plans={plans}
                  paused={!!data.plans?.paused}
                  busy={planning.isPending}
                  open={open}
                  act={act}
                  settings={() => go("Settings")}
                />
              )}
              {overview && (
                <Section title="Agents" count={agents.length}>
                  <Agents
                    data={data}
                    list={[
                      ...active,
                      ...agents.filter((a) => a.status !== "running"),
                    ].slice(0, 6)}
                    open={open}
                  />
                </Section>
              )}
              {page === "My tasks" && (
                <MyTasks
                  data={data}
                  list={mine}
                  matches={matches}
                  open={open}
                />
              )}
              {overview ? (
                <Section
                  title="Pull requests"
                  count={prs.length}
                  go={() => go("Pull requests")}
                >
                  <Pulls data={data} list={prs.slice(0, 4)} open={open} />
                </Section>
              ) : (
                (page === "Pull requests" || page === "Reviews") && (
                  <PullRequests
                    data={data}
                    list={filtered}
                    query={query}
                    matches={matches}
                    open={open}
                  />
                )
              )}
              {page === "Worktrees" && (
                <Worktrees
                  worktrees={worktrees}
                  agents={agents}
                  matches={matches}
                  open={open}
                  canRemove={demoMode || !!data.csrf}
                  ask={() =>
                    show({ kind: "worktrees", worktrees: worktrees.selected })
                  }
                />
              )}
              {(overview || page === "Crashes" || page === "ANRs") && (
                <Issues list={relevant} overview={overview} open={open} />
              )}
            </>
          ) : null}
        </main>
        {rail && <LatestUpdates data={context} open={open} />}
        {notice && (
          <div className="toast" role="status">
            {[opening.error?.message, planning.error?.message].includes(
              notice,
            ) ? (
              <TriangleAlert />
            ) : (
              <Check />
            )}
            {notice}
          </div>
        )}
        <Dialog.Root
          open={!!overlay || !!taskId}
          onOpenChange={(v) => {
            if (!v) close();
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="backdrop" />
            <Dialog.Popup
              key={overlay?.kind ?? taskId}
              className={
                "popup " +
                (inspect
                  ? "drawer"
                  : overlay &&
                      ["launch", "start", "publish"].includes(overlay.kind)
                    ? "project-form launch-form"
                    : overlay?.kind === "pair"
                      ? "project-form launch-form" +
                        (overlay.started ? "" : " wide")
                      : overlay?.kind === "compare"
                        ? "compare"
                        : !overlay && taskId
                          ? "drawer task-panel"
                          : "")
              }
            >
              <button className="close" aria-label="Close" onClick={close}>
                <X />
              </button>
              {!overlay &&
                taskId &&
                (project && task ? (
                  <TaskPanel
                    project={project}
                    data={context}
                    live={data}
                    keep={keepFor(task.id)}
                    demo={demoMode}
                    task={task}
                    open={open}
                    show={show}
                  />
                ) : (
                  <Dialog.Title>
                    {loading || (!demoMode && project && detail.isPending)
                      ? "Loading task…"
                      : "Task unavailable"}
                  </Dialog.Title>
                ))}
              {overlay?.kind === "launch" && launchProject && (
                <>
                  <NewAgent
                    tools={toolsFor(launchProject.sourceId)}
                    project={launchProject}
                    data={{
                      ...(launchElsewhere ? data : context),
                      // The project lists only the pull requests of its tasks.
                      prs: overlay.plan
                        ? pulls
                        : (launchElsewhere ? data : context).prs,
                      tasks:
                        project && !launchElsewhere
                          ? projectTasks
                          : tasks.filter((t) => inProject(t, launchProject)),
                    }}
                    demo={demoMode}
                    initialTask={task}
                    draft={overlay}
                    agents={agents}
                    planned={plans.length}
                    busy={launch.isPending || planning.isPending}
                    submit={(value: Launch, condition?: Condition) => {
                      if (condition)
                        act({
                          type: "create",
                          request: value,
                          condition,
                          replaces: overlay.plan?.id,
                        });
                      else if (!client.isMutating({ mutationKey: ["launch"] }))
                        launch.mutate(value);
                    }}
                    cancel={close}
                  />
                  {launch.isError && (
                    <p role="alert" className="failed">
                      {launch.error.message} Check{" "}
                      {launch.variables
                        ? orchestratorNames[launch.variables.orchestrator]
                        : "the agent tool"}{" "}
                      before retrying.
                    </p>
                  )}
                  {launch.isPending && (
                    <p role="status">
                      {launch.variables?.existingAgentId
                        ? "Sending to agent…"
                        : launch.variables?.worktreeId
                          ? "Starting agent…"
                          : "Creating worktree and starting agent…"}
                    </p>
                  )}
                </>
              )}
              {overlay?.kind === "pair" && (
                <NewComparison
                  tools={toolsFor(overlay.project.sourceId)}
                  project={overlay.project}
                  task={overlay.task}
                  started={overlay.started}
                  data={{ ...context, tasks: projectTasks }}
                  assignments={data.assignments}
                  demo={demoMode}
                  send={send}
                  settled={(error) => {
                    if (error) refreshAccounts();
                    return refresh();
                  }}
                  cancel={close}
                  done={(launched) => {
                    setOverlay(undefined);
                    setNotice(
                      launched.length > 1 &&
                        launched.every(
                          (l) => l.status === "started" && !l.accountChanged,
                        )
                        ? launchNotice(launched[0], "Two agents launched")
                        : launched.map((l) => launchNotice(l)).join(" "),
                    );
                  }}
                />
              )}
              {overlay?.kind === "compare" && (
                <Compare
                  data={context}
                  live={data}
                  refreshed={live.dataUpdatedAt}
                  project={overlay.project}
                  task={overlay.task}
                  keep={keepFor(overlay.task.id)}
                />
              )}
              {selected && !inspect && (
                <Dialog.Title>Item no longer available</Dialog.Title>
              )}
              {inspect?.kind === "Plan" && (
                <PlanDetails
                  plan={inspect.value}
                  paused={!!data.plans?.paused}
                  project={projectFor(inspect, data)}
                  busy={planning.isPending}
                  act={act}
                  change={() => change(inspect.value)}
                  meet={
                    demoMode
                      ? () => {
                          setExample((old) =>
                            simulateCondition(old, inspect.value.id),
                          );
                          show();
                        }
                      : undefined
                  }
                />
              )}
              {planning.isError && (
                <p className="failed" role="alert">
                  {planning.error.message}
                </p>
              )}
              {inspect && inspect.kind !== "Plan" && (
                <Details
                  key={key(inspect)}
                  readOnly={
                    (!!projectId || !canStart) && inspect.kind !== "Agent"
                  }
                  entry={inspect}
                  checkout={checkout?.repository}
                  project={elsewhere ? undefined : project}
                  data={elsewhere ? data : context}
                  prs={pulls}
                  hide={hideQuiet}
                  agents={agents}
                  open={open}
                  show={show}
                />
              )}
              {overlay?.kind === "start" && (
                <NewAgent
                  tools={toolsFor(
                    (overlay.entry?.kind === "Task"
                      ? projectFor(overlay.entry, data)?.sourceId
                      : undefined) ?? checkout?.id,
                  )}
                  demo={demoMode}
                  data={data}
                  cancel={close}
                  entry={overlay.entry}
                  busy={action.isPending}
                  submit={action.mutate}
                />
              )}
              {overlay?.kind === "search" && (
                <SearchPanel data={context} open={open} go={go} />
              )}
              {overlay?.kind === "version" && (
                <ConfirmUpdate
                  type={overlay.type}
                  update={update}
                  close={close}
                />
              )}
              {overlay?.kind === "worktrees" && (
                <ConfirmRemoval
                  list={overlay.worktrees}
                  confirm={() => {
                    worktrees.remove(overlay.worktrees);
                    show();
                    document.querySelector("main")?.scrollTo(0, 0);
                  }}
                />
              )}
              {overlay?.kind === "publish" && (
                <ConfirmPublish
                  asked={overlay.agent}
                  agent={agents.find((a) => a.id === overlay.agent.id)}
                  busy={publishing.isPending}
                  error={publishing.error?.message}
                  submit={(request) => {
                    if (!client.isMutating({ mutationKey: ["publish"] }))
                      publishing.mutate({ agent: overlay.agent, request });
                  }}
                  cancel={close}
                />
              )}
              {overlay?.kind === "stop" && (
                <>
                  <Dialog.Title>Stop this run?</Dialog.Title>
                  <p>{overlay.agent.title}</p>
                  <button
                    className="secondary failed"
                    disabled={action.isPending}
                    onClick={() =>
                      action.mutate({ type: "stop", id: overlay.agent.id })
                    }
                  >
                    Confirm stop
                  </button>
                </>
              )}
              {action.isError && (
                <p className="failed" role="alert">
                  {action.error.message}
                </p>
              )}
              {action.isPending && <p>Sending request…</p>}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </OpenAgent.Provider>
  );
  return (
    <Busy.Provider value={busyTasks(data, projectData)}>{view}</Busy.Provider>
  );
}
