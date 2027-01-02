import { withServices } from "../../shared/services.ts";
import { bot } from "./bots.mjs";
import { toolList } from "./tools.mjs";

// Answers for a page outside the demo. A proof can change what they hold, and the
// page reads it with its next request.
const linkedOnly = {
  id: "567",
  title: "Linked only",
  url: "",
  linkedOnly: true,
};

// The dashboard gives its token with each read, and the page sends it with each change.
export const withToken = { "x-ducky-token": "example" };

// Answers with one agent and one task, and returns that overview.
export async function answerOverview(page) {
  const synthetic = {
    agents: [
      {
        id: "sample1",
        orchestrator: "paseo",
        canStop: true,
        canOpen: false,
        url: "paseo://h/local/agent/sample1",
        title: "Test session",
        provider: "codex",
        status: "running",
        updatedAt: new Date().toISOString(),
      },
    ],
    tasks: [{ id: "123", title: "Synthetic task", url: "" }, linkedOnly],
    prs: [],
    errors: { github: "Unavailable" },
    sources: [
      {
        orchestrators: ["paseo"],
        id: "p1",
        name: "Android",
        workspaceCount: 0,
        workspaces: [],
      },
    ],
    projects: [],
  };
  await page.route("**/api/**", (route) => {
    const req = route.request();
    if (new URL(req.url()).pathname === "/api/page/overview")
      return route.fulfill({ json: synthetic, headers: withToken });
    if (req.url().includes("/api/page/accounts?"))
      return route.fulfill({
        json: { accounts: [{ id: "one", name: "One", usable: true }] },
      });
    if (req.url().includes("/api/page/events?"))
      return route.fulfill({ json: { events: [] } });
    if (req.url().includes("/api/page/refusals?"))
      return route.fulfill({ json: { refusals: [] } });
    if (req.url().includes("/api/page/tools?"))
      return route.fulfill({ json: toolList });
    if (req.url().includes("/api/page/models?"))
      return route.fulfill({
        json: [
          { id: "sample-model", model: "Sample", thinkingOptionIds: ["low"] },
        ],
      });
    return route.abort();
  });
  return synthetic;
}

// Answers with a project too: three agents, a pull request and a task that only a
// branch names.
export async function answerProject(page) {
  const synthetic = await answerOverview(page);
  const projectId = crypto.randomUUID();
  const project = withServices({
    id: projectId,
    name: "Example project",
    repository: "example/android",
    workspaceName: "Example",
    workspaceId: "demo",
    sourceId: "p1",
    tasks: { tracker: "asana", kind: "project", id: "345" },
  });
  synthetic.projects = [project];
  synthetic.bots = [
    bot("p1", "Builder"),
    bot("p1", "Fixer", { kind: "implementer" }),
  ];
  const scoped = {
    ...synthetic,
    agents: [
      {
        ...synthetic.agents[0],
        status: "done",
        unread: true,
        workspace: { id: "demo", name: "Example" },
        taskLinks: [
          { taskId: "123", via: "agent" },
          { taskId: "567", via: "branch" },
        ],
      },
      {
        ...synthetic.agents[0],
        id: "other",
        title: "Unlinked session",
        url: undefined,
      },
      {
        ...synthetic.agents[0],
        id: "done",
        taskId: "789",
        title: "Finished without PR",
        status: "done",
        unread: true,
        url: undefined,
      },
    ],
    tasks: [
      linkedOnly,
      {
        id: "123",
        title: "Example task",
        url: "https://app.asana.com/0/0/123",
      },
      { id: "456", title: "Second task", url: "" },
      { id: "789", title: "Third task", url: "" },
    ],
    assignments: [],
    errors: {},
    prs: [
      {
        number: 42,
        baseRefName: "develop",
        isCrossRepository: false,
        title: "Shared PR",
        url: "https://github.com/example/android/pull/42",
        branch: "demo",
        taskIds: ["123", "456"],
        headRefOid: "a".repeat(40),
        ci: "failed",
        review: "pending",
      },
    ],
  };
  // Both list the same agents, as the server does.
  synthetic.agents = scoped.agents;
  const ofProject =
    /\/api\/(page\/(author|commenter|merged|project|pulls|task|worktrees?)\?)/;
  await page.route(ofProject, (route) =>
    route.fulfill({
      json: route.request().url().endsWith("&task=123")
        ? {
            task: {
              ...scoped.tasks[1],
              description: "Private Asana description",
            },
            prs: scoped.prs,
          }
        : // What Ducky keeps in its database is the same in both answers.
          {
            ...scoped,
            ...{ compass: synthetic.compass, garden: synthetic.garden },
            lessons: synthetic.lessons,
          },
    }),
  );
  return { synthetic, scoped, projectId };
}

// Answers for the form that starts an agent on a task. The proof puts its bots and its
// workflows in `server`, and can change what Ducky knows or refuses. `server.posts` has
// what the page sent.
export async function answerTask(page) {
  const root = "/work/app";
  const task = {
    ...{ id: "42", title: "Sample task", url: "" },
    projects: [{ id: "7", name: "Backlog" }],
  };
  const project = withServices({
    ...{ id: "11111111-1111-4111-8111-111111111111", name: "Backlog" },
    ...{ repository: "example/app", sourceId: root },
    ...{ workspaceId: root, workspaceName: "Base" },
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  const server = { posts: [] };
  const overview = () => ({
    ...{ agents: [], prs: [], errors: {} },
    tasks: server.tasks ?? [task],
    bots: server.bots,
    projects: server.projects ?? [project],
    unavailable: server.unavailable,
    workflows: server.workflows,
    completions: server.completions,
    ...{ assignments: server.assignments, plans: server.plans },
    sources: server.sources ?? [
      {
        ...{ id: root, name: "App", repository: "example/app" },
        ...{ orchestrators: ["paseo"] },
        ...{ workspaceCount: 1, workspaces: [{ id: root, name: "Base" }] },
      },
    ],
  });
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const refuse = (error) => route.fulfill({ status: 409, json: { error } });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      server.posts.push([pathname, body]);
      if (server.answer) return server.answer.then(refuse);
      if (server.refused) return refuse(server.refused);
      server.accept?.();
      return route.fulfill({
        json: {
          assignment: {
            ...body,
            status: "started",
            createdAt: "2026-01-01T00:00:00Z",
          },
        },
      });
    }
    if (pathname === "/api/page/tools")
      return route.fulfill({ json: toolList });
    if (pathname === "/api/page/models") return route.fulfill({ json: [] });
    if (pathname === "/api/page/can-stack")
      return route.fulfill({ json: { can: true } });
    if (pathname === "/api/page/accounts")
      return route.fulfill({
        json: {
          accounts: [{ id: "one", name: "One", usable: true }],
          sourceId: root,
        },
      });
    if (pathname === "/api/page/commenter")
      return server.unread
        ? refuse("Ducky could not read your GitHub account.")
        : route.fulfill({
            json: { account: "sample-owner", audience: "private" },
          });
    if (pathname.endsWith("/start"))
      return server.noBase
        ? refuse("Git did not answer.")
        : route.fulfill({
            json: { commit: "a".repeat(40), latest: true, base: "trunk" },
          });
    if (pathname === "/api/page/task")
      return route.fulfill({ json: { task, prs: [] } });
    return route.fulfill({ json: overview() });
  });
  return { server, task, project };
}
