import { diskHere } from "./computers/disk.ts";
import { folder, temporary } from "../testing/folder.ts";
import { type TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Agent } from "../shared/schema/agents.ts";
import { type EarlyStart } from "../shared/schema/early.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { realGit, type Git } from "./git.ts";
import { defaultBranch } from "./orchestrators/index.ts";
import { createOverlaps } from "./overlaps.ts";
import { prepared } from "./prepared.fixture.ts";
import { withServices } from "../shared/services.ts";

export const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
    { cwd, stdio: "pipe", encoding: "utf8" },
  ).trim();

// Thirty lines, where some are different.
export const text = (edits: Record<number, string> = {}) =>
  Array.from({ length: 30 }, (_, i) => (edits[i + 1] ?? i + 1) + "\n").join("");

const names = ["a", "b", "c"];

const copy = prepared("overlaps", (tmp) => {
  const root = join(tmp, "app");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "shared.txt"), text());
  writeFileSync(join(root, "gone.txt"), "bye\n");
  writeFileSync(join(root, "asset.bin"), "asset\n");
  writeFileSync(join(root, "table.lock"), "table\n");
  writeFileSync(join(root, ".gitignore"), "secret.env\n");
  writeFileSync(
    join(root, ".gitattributes"),
    "*.bin filter=planted\n*.lock merge=planted\n",
  );
  git(root, "add", ".");
  git(root, "commit", "-qm", "Start");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(
    root,
    ...["symbolic-ref", "refs/remotes/origin/HEAD"],
    "refs/remotes/origin/main",
  );
  for (const name of names)
    git(root, "worktree", "add", "-q", "-b", name, join(tmp, name));
});

// The main checkout, and a worktree on each of the branches a, b and c.
export function repository() {
  const tmp = copy();
  const root = join(tmp, "app");
  // The copies still name each other's first place.
  for (const name of names) {
    const link = join(root, ".git/worktrees", name);
    writeFileSync(join(tmp, name, ".git"), `gitdir: ${link}\n`);
    writeFileSync(join(link, "gitdir"), join(tmp, name, ".git\n"));
  }
  const tree = (name: string) => join(tmp, name);
  const write = (name: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files))
      writeFileSync(join(tree(name), path), content);
  };
  return {
    root,
    tree,
    write,
    commit(name: string, files: Record<string, string>) {
      write(name, files);
      git(tree(name), "add", ".");
      git(tree(name), "commit", "-qm", "Work");
      return git(tree(name), "rev-parse", "HEAD");
    },
    // Makes a commit for each of these files, on top of another commit. No branch has
    // it.
    commits(parent: string, contents: Partial<Record<string, string>>[]) {
      const stream = contents.flatMap((files, i) => [
        ...["commit refs/made/" + i, "mark :" + (i + 1)],
        ...["committer T <t@example.com> 1 +0000", "data 4", "Work"],
        "from " + parent,
        ...Object.entries(files).flatMap(([path, content]) => [
          "M 100644 inline " + path,
          "data " + Buffer.byteLength(content!),
          content!,
        ]),
        "get-mark :" + (i + 1),
      ]);
      return execFileSync(
        "git",
        ["fast-import", "--quiet", "--force", "--cat-blob-fd=1"],
        { cwd: root, input: stream.join("\n") + "\n", encoding: "utf8" },
      )
        .trim()
        .split("\n");
    },
  };
}

export type Repository = ReturnType<typeof repository>;

const number = (name: string) =>
  names.includes(name) ? names.indexOf(name) + 1 : Number(name);

export const url = (name: string) =>
  "https://github.com/example/app/pull/" + number(name);

export const issue = (name: string) => "example/app#" + (100 + number(name));

export const pull = (
  branch: string,
  headRefOid: string,
  more: Partial<PR> = {},
): PR => ({
  number: number(branch),
  title: "Change",
  url: url(branch),
  branch,
  headRefOid,
  baseRefName: "main",
  isCrossRepository: false,
  mine: true,
  review: "pending",
  taskIds: [issue(branch)],
  updatedAt: "2026-01-01T00:00:00Z",
  ...more,
});

export const project = (root: string) =>
  withServices({
    id: "project",
    name: "App",
    repository: "example/app",
    sourceId: root,
    workspaceId: root,
    workspaceName: "App",
    tasks: { tracker: "github" as const },
  });

const stores = () =>
  readdirSync(temporary).filter((n) => n.startsWith("ducky-trials-"));

// What the overview would ask, for these pull requests and agents.
export function start(
  t: TestContext,
  f: Repository,
  fetchCommit: Git["fetchCommit"] = async () => {
    throw Error("Nothing should be fetched");
  },
) {
  const before = new Set(stores());
  const overlaps = createOverlaps(
    { disk: diskHere, git: { ...realGit, fetchCommit } },
    () => (_, branch) => state.early[branch],
  );
  t.after(() => overlaps.close());
  const state = {
    prs: [] as PR[],
    agents: [] as Agent[],
    more: {} as Partial<Snapshot>,
    over: [] as string[],
    // How a task started from the code of others, by its branch.
    early: {} as Record<string, EarlyStart | undefined>,
  };
  const show = () =>
    overlaps.show(
      {
        tasks: ["a", "b", "c"].map((n) => ({
          id: issue(n),
          title: "Task",
          url: "",
        })),
        errors: {},
        projects: [project(f.root)],
        csrf: "",
        ...state,
        ...state.more,
      } as Snapshot,
      {
        disk: diskHere,
        worktrees: realGit.worktrees,
        defaultBranch: (root) => defaultBranch(realGit, root),
      },
      ({ id }) => state.over.includes(id),
    );
  return {
    ...overlaps,
    state,
    show,
    // Asks, waits for the comparison, and asks again.
    async compared() {
      await show();
      await overlaps.idle();
      const { list, ...rest } = (await show())!;
      await overlaps.idle();
      return { list, ...rest };
    },
    stores: () => stores().filter((name) => !before.has(name)),
  };
}

export const agentIn = (
  f: Repository,
  name: string,
  more: Partial<Agent> = {},
): Agent => ({
  id: "agent-" + name,
  title: "Work",
  orchestrator: "paseo",
  provider: "codex",
  canStop: false,
  canOpen: false,
  status: "idle",
  updatedAt: "2026-01-01T00:00:00Z",
  taskId: issue(name),
  checkout: f.tree(name),
  branch: name,
  ...more,
});

// Lists the Git commands that started since the last call.
export function traceGit(t: TestContext) {
  const trace = join(folder("trace"), "events");
  writeFileSync(trace, "");
  const before = process.env.GIT_TRACE2_EVENT;
  process.env.GIT_TRACE2_EVENT = trace;
  t.after(() => {
    if (before === undefined) delete process.env.GIT_TRACE2_EVENT;
    else process.env.GIT_TRACE2_EVENT = before;
  });
  return () => {
    const started = readFileSync(trace, "utf8")
      .split("\n")
      .filter((line) => line.includes('"event":"start"'));
    writeFileSync(trace, "");
    return started;
  };
}

// How many of these commands have this word.
export const having = (started: string[], word: string) =>
  started.filter((line) => line.includes(`"${word}"`)).length;

export const digest = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => {
      const hash = createHash("sha256").update(readFileSync(path));
      return path + " " + hash.digest("hex");
    });
