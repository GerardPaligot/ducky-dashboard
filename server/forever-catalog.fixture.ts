// What the agent tool and Git say about the small world of `forever.fixture.ts`.
import { type Disk } from "./computers/disk.ts";
import { type World } from "./forever.fixture.ts";
import { root, tree } from "./forever-team.fixture.ts";
import { type Git } from "./git.ts";
import { type Catalog } from "./orchestrators/index.ts";

type Known = {
  disk: Disk;
  git: Git;
  isAway: () => boolean;
  repository: string;
  silent: () => Catalog["away"];
};

export const catalogOf = (
  {
    agents,
    launches,
    now,
    outage,
  }: Pick<World, "agents" | "launches" | "now" | "outage">,
  { disk, git, isAway, repository, silent: away }: Known,
) => {
  const silent = outage === "tool";
  const folderOf = (id?: string) =>
    launches.find((l) => l.requestId === id)?.workspaceId ?? root;
  const paths = [root, tree].map(
    (path) =>
      [
        path,
        { root, name: "Main", handles: { paseo: { name: "App" } } },
      ] as const,
  );
  return {
    agents:
      silent || isAway()
        ? []
        : agents.map(
            ({ asks: _, completed: __, said: ___, job: ____, ...row }) => ({
              ...{ ...row, orchestrator: "paseo", provider: "codex" },
              ...{ account: "codex", title: "Work", parsableTitle: "" },
              ...{
                sourceId: root,
                reusable: true,
                canStop: true,
                canOpen: true,
              },
              cwd: folderOf(row.launchId),
              workspace: { id: folderOf(row.launchId), name: "" },
            }),
          ),
    ...{
      working: [],
      absent: [],
      notHere: [],
      older: [],
      ambiguous: new Set(),
    },
    errors: silent ? ["paseo"] : [],
    reasons: new Map(),
    known: new Map([["paseo", { roots: new Set([root]), at: now }]]),
    memory: { origins: new Map() },
    away: away(),
    sources: [
      {
        home: root,
        project: {
          ...{ id: root, name: "App", orchestrators: ["paseo"] },
          repository,
          ...{ workspaceCount: 1, workspaces: [{ id: root, name: "Main" }] },
        },
        origin: {
          code: 0,
          address: { kind: "known", repository: "example/app" },
          repository: "example/app",
        },
        handles: { paseo: { id: "app", name: "App" } },
      },
    ],
    workspaces: new Map(paths),
    disk,
    worktrees: () => git.worktrees(root),
    defaultBranch: async () => "origin/main",
  } as unknown as Catalog;
};
