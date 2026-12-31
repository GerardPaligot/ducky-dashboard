// The worktrees of a page outside the demo.
export const worktree = (name, digit, more = {}) => ({
  id: "/work/" + name,
  title: "Task " + name,
  project: "App",
  sourceIds: ["/work/app"],
  main: false,
  branch: "ducky/" + name + "-4b629593-716a-428b-9761-54e93e183073",
  head: digit.repeat(40),
  group: "safe",
  kept: false,
  reason: "task-complete",
  removable: true,
  activeAt: "2026-01-31T10:00:00Z",
  files: 0,
  commits: 0,
  agents: [],
  ...more,
});
export const stays = { reason: undefined, removable: false };
const project = {
  ...{ id: "a1", name: "App", repository: "example/app" },
  ...{ sourceId: "/work/app", workspaceId: "/work/app", workspaceName: "app" },
  tasks: { tracker: "github" },
  services: {
    agents: {},
    tasks: { source: { tracker: "github" } },
    code: { repository: "example/app" },
  },
};
export const snapshot = {
  ...{ agents: [], prs: [], tasks: [], projects: [project] },
  ...{ sources: [], errors: {}, csrf: "proof" },
};
