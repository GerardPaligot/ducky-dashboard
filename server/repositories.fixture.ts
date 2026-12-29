import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isNumbered } from "../shared/launch.ts";
import {
  isBelow,
  type Git,
  type Programs,
  type Store,
  type Worktrees,
} from "./git.ts";

// Repositories in memory, which answer the questions of `git.ts` without a process. The
// files of a worktree and the links between the Git folders are on the disk, because
// Ducky reads them too. `git.test.ts` compares every answer with the real Git.

// What a test does to a repository. `git.test.ts` has the same with the real Git.
export interface Author {
  // A repository on the branch main, without a commit.
  init(path: string, origin?: string): void;
  // Puts these files in the next commit, or all of them.
  add(cwd: string, ...paths: string[]): void;
  // Commits what was added. It can be nothing. `at` is in seconds.
  commit(cwd: string, message?: string, at?: number): string;
  // A commit on top of another one, with the same files. No branch has it.
  commitOn(cwd: string, parent: string, message?: string): string;
  // The commit of a name.
  id(cwd: string, name?: string): string;
  // Every commit that a branch leads to.
  commits(cwd: string): string[];
  // The branch it is on. Nothing for a commit without a branch.
  branchOf(cwd: string): string;
  setRef(cwd: string, ref: string, commit: string): void;
  deleteRef(cwd: string, ref: string): void;
  // Changes the address of origin, or adds it. Null removes it, with its branches.
  setOrigin(cwd: string, url: string | null): void;
  // The branch that origin/HEAD names, which does not have to exist.
  setDefault(cwd: string, branch: string | null): void;
  // Origin is this other repository from now on, whatever its address says. Null when it
  // does not answer.
  connect(cwd: string, remote: string | null): void;
  fetch(cwd: string): void;
  // On a new branch, or on this commit without one. Else on a branch that exists.
  addWorktree(
    cwd: string,
    path: string,
    on: { create: string; from?: string } | { detach: string } | string,
  ): void;
  // A clone without files of its own.
  cloneBare(from: string, path: string): void;
  removeWorktree(cwd: string, path: string): void;
  lock(cwd: string, path: string): void;
  branch(cwd: string, name: string, at?: string): void;
  renameBranch(cwd: string, name: string): void;
  // Goes to a branch, a new one, or a commit without a branch.
  checkout(
    cwd: string,
    to: { create: string } | { detach: string } | string,
  ): void;
  // Moves the branch, and gives the files of this commit back.
  reset(cwd: string, name: string): void;
  // Merges a branch with a commit of its own, which has the files of that branch.
  merge(cwd: string, name: string): string;
  // The text that Git keeps with this ID.
  textOf(cwd: string, id: string): string;
}

type Entry = { id: string; mode: string };
type Tree = Map<string, Entry>;

interface Commit {
  tree: string;
  parents: string[];
  at: number;
  message?: string;
}

interface Objects {
  texts: Map<string, Buffer>;
  trees: Map<string, Tree>;
  commits: Map<string, Commit>;
}

interface Place {
  // Its private Git folder: the shared one for the main checkout.
  name: string | null;
  head: { branch: string } | { commit: string };
  index: Tree;
  moves: { commit: string; at: number }[];
  locked: boolean;
}

interface Repository extends Objects {
  id: string;
  refs: Map<string, string>;
  // The branch that origin/HEAD names.
  fallback?: string;
  origin?: string;
  remote?: string;
  bare?: boolean;
  upstreams: Map<string, string>;
  places: Place[];
  // The commits that each branch was on.
  past: Map<string, string[]>;
}

const sha = (...parts: (string | Buffer)[]) => {
  const hash = createHash("sha1");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
};

const textId = (text: Buffer) => sha(`blob ${text.length}\0`, text);

// As Git, which a test can also give a date.
const later = () => {
  const { GIT_COMMITTER_DATE: date } = process.env;
  return Math.floor((date ? Date.parse(date) : Date.now()) / 1000);
};

const byName = (a: string, b: string) => Buffer.from(a).compare(Buffer.from(b));

const same = (a?: Entry, b?: Entry) => a?.id === b?.id && a?.mode === b?.mode;

const heads = "refs/heads/";
const remotes = "refs/remotes/origin/";

// How Git fails, as `execFile` reports it.
const failure = (more: object, stderr = "") =>
  Object.assign(Error("Command failed: git"), {
    ...{ code: null, killed: false, signal: null, stdout: "", stderr },
    ...more,
  });

export type Failure = "slow" | "not installed" | "unreadable" | number;

export const failed = (how: Failure) =>
  how === "slow"
    ? failure({ killed: true, signal: "SIGTERM" })
    : how === "not installed"
      ? // Node found no program to start, so it has no exit code.
        Object.assign(Error("spawn git ENOENT"), { code: "ENOENT" })
      : how === "unreadable"
        ? failure({ code: 128 }, "fatal: not a git repository\n")
        : failure({ code: how });

const fatal = (message: string) =>
  failure({ code: 128 }, `fatal: ${message}\n`);

// Fails the test also when Ducky hides the error, because an answer that is only a guess
// would prove nothing.
function unknown(what: string): never {
  const error = Error(
    `The repository in memory does not know ${what}. Teach it in server/repositories.fixture.ts, with its check in server/git.test.ts. See "Git in the tests" in .agents/docs/quality.md.`,
  );
  queueMicrotask(() => {
    throw error;
  });
  throw error;
}

export function createRepositories() {
  const known = new Map<string, Repository>();
  const stores = new Map<string, Objects & { root: string }>();
  // Runs before each question, and can make it wait or fail.
  const before = new Set<(name: string, cwd: string) => unknown>();
  const asked: { name: string; cwd: string; args?: unknown[] }[] = [];
  // Of the question that starts now.
  let args: unknown[] | undefined;
  let made = 0;

  // The folder that has `.git`, as Git finds it.
  function find(cwd: string) {
    let top = realpathSync(cwd);
    while (!existsSync(join(top, ".git"))) {
      if (existsSync(join(top, "repository"))) break;
      if (top === dirname(top))
        throw fatal(
          "not a git repository (or any of the parent directories): .git",
        );
      top = dirname(top);
    }
    const inside = !existsSync(join(top, ".git"));
    const link = join(top, ".git");
    let folder = inside ? top : link;
    if (!inside && lstatSync(link).isFile())
      folder = readFileSync(link, "utf8").replace("gitdir: ", "").trim();
    const linked = basename(dirname(folder)) === "worktrees";
    const shared = linked ? dirname(dirname(folder)) : folder;
    let repo: Repository | undefined;
    try {
      repo = known.get(readFileSync(join(shared, "repository"), "utf8"));
    } catch {
      // Handled below.
    }
    const name = linked ? basename(folder) : null;
    const place = repo?.places.find((p) => p.name === name);
    if (!repo || !place) throw fatal(`not a git repository: ${folder}`);
    return { repo, place, top: inside ? undefined : top, folder, shared };
  }
  // Outside a repository, `git diff` has its own exit code.
  function isInside(cwd: string) {
    try {
      return !!find(cwd);
    } catch {
      return false;
    }
  }
  const withFiles = (cwd: string) => {
    const found = find(cwd);
    if (!found.top) throw fatal("this operation must be run in a work tree");
    return { ...found, top: found.top };
  };

  // Objects.
  const keepTree = (objects: Objects, tree: Tree) => {
    const rows = [...tree].sort(([a], [b]) => byName(a, b));
    const id = sha("tree", JSON.stringify(rows));
    objects.trees.set(id, new Map(rows));
    return id;
  };
  const commitOf = (objects: Objects, id: string) => {
    const commit = objects.commits.get(id);
    if (!commit) throw fatal(`bad object ${id}`);
    return commit;
  };
  const treeOf = (objects: Objects, commit: string) =>
    objects.trees.get(commitOf(objects, commit).tree)!;
  // These commits and all that they come from.
  function history(objects: Objects, ...starts: string[]) {
    const seen = new Set<string>();
    const left = [...starts];
    for (let id = left.pop(); id; id = left.pop()) {
      if (seen.has(id)) continue;
      left.push(...commitOf(objects, id).parents);
      seen.add(id);
    }
    return seen;
  }
  function commonOf(objects: Objects, a: string, b: string) {
    const inA = history(objects, a);
    const common = [...history(objects, b)].filter((id) => inA.has(id));
    const best = common.filter(
      (id) => !common.some((c) => c !== id && history(objects, c).has(id)),
    );
    if (best.length > 1) unknown("which of several common commits Git takes");
    return best.at(0);
  }

  // Names.
  const headOf = (repo: Repository, { head }: Place) =>
    "commit" in head ? head.commit : repo.refs.get(heads + head.branch);
  function idOf({ repo, place }: ReturnType<typeof find>, name: string) {
    const bare = name.replace(/\^\{commit\}$/, "");
    const isShort = /^[0-9a-f]{7,39}$/.test(bare);
    const id = /^[0-9a-f]{40}$/.test(bare)
      ? bare
      : bare === "HEAD"
        ? headOf(repo, place)
        : /[~^:@{]/.test(bare)
          ? unknown(`the name ${name}`)
          : bare === "origin/HEAD" || bare === remotes + "HEAD"
            ? repo.refs.get(remotes + repo.fallback)
            : ["", "refs/", "refs/tags/", heads, "refs/remotes/"]
                .map((start) => repo.refs.get(start + bare))
                .concat(
                  isShort
                    ? [...repo.commits.keys()].find((c) => c.startsWith(bare))
                    : [],
                )
                .find((id) => id);
    if (!id || !repo.commits.has(id))
      throw fatal(`ambiguous argument '${name}': unknown revision`);
    return id;
  }
  // As `for-each-ref`, with the name origin/HEAD when its branch exists.
  function refsIn(repo: Repository, start: string) {
    const rows = [...repo.refs];
    const main = repo.fallback && repo.refs.get(remotes + repo.fallback);
    if (main) rows.push([remotes + "HEAD", main]);
    return rows
      .filter(
        ([ref]) => ref === start || ref.startsWith(start.replace(/\/?$/, "/")),
      )
      .sort(([a], [b]) => byName(a, b));
  }
  const tips = (repo: Repository, ...starts: string[]) =>
    starts.flatMap((start) => refsIn(repo, start).map(([, id]) => id));
  function moveRef(repo: Repository, ref: string, id: string) {
    repo.refs.set(ref, id);
    if (ref.startsWith(heads))
      repo.past.set(ref, [id, ...(repo.past.get(ref) ?? [])]);
  }
  function moveHead(
    repo: Repository,
    place: Place,
    commit: string,
    at = later(),
  ) {
    if ("commit" in place.head) place.head = { commit };
    else moveRef(repo, heads + place.head.branch, commit);
    place.moves.unshift({ commit, at });
  }

  // Files.
  function readEntry(
    objects: Objects | undefined,
    path: string,
  ): Entry | undefined {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info || info.isDirectory()) return;
    if (!info.isFile() && !info.isSymbolicLink())
      return unknown("a file of this kind");
    const link = info.isSymbolicLink();
    const text = link ? Buffer.from(readlinkSync(path)) : readFileSync(path);
    const id = textId(text);
    objects?.texts.set(id, text);
    return {
      id,
      mode: link ? "120000" : info.mode & 0o100 ? "100755" : "100644",
    };
  }
  function writeFiles(repo: Repository, top: string, from: Tree, to: Tree) {
    for (const path of from.keys())
      if (!to.has(path)) {
        rmSync(join(top, path), { force: true });
        for (let dir = dirname(path); dir !== "."; dir = dirname(dir)) {
          if (readdirSync(join(top, dir)).length) break;
          rmSync(join(top, dir), { recursive: true });
        }
      }
    for (const [path, entry] of to) {
      const file = join(top, path);
      if (same(readEntry(undefined, file), entry)) continue;
      mkdirSync(dirname(file), { recursive: true });
      rmSync(file, { force: true });
      const text = repo.texts.get(entry.id)!;
      if (entry.mode === "120000") symlinkSync(text.toString(), file);
      else {
        writeFileSync(file, text);
        chmodSync(file, entry.mode === "100755" ? 0o755 : 0o644);
      }
    }
  }
  // Ducky copies this file, and looks at its date and size.
  const writeIndex = (folder: string, index: Tree) =>
    writeFileSync(join(folder, "index"), JSON.stringify([...index]));

  // The rules of the simple patterns. The last one that fits decides.
  function rulesOf(top: string, shared: string) {
    const read = (path: string) =>
      (existsSync(path) ? readFileSync(path, "utf8") : "")
        .split(/\r?\n/)
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => {
          const not = line.startsWith("!");
          const whole = line.slice(not ? 1 : 0);
          // All that is in a folder.
          const inside = whole.endsWith("/**");
          const text = inside ? whole.slice(0, -"/**".length) : whole;
          if (/[?[\]\\]|\*\*|\s$/.test(text)) unknown(`the rule ${line}`);
          const folder = text.endsWith("/");
          const name = text.replace(/\/$/, "").replace(/^\//, "");
          const fixed = inside || /\/./.test(text) || text.startsWith("/");
          const words = name
            .split("*")
            .map((word) => word.replace(/[.+^${}()|]/g, "\\$&"));
          return {
            ignores: !not,
            fits: (path: string, isFolder: boolean) =>
              (!folder || isFolder) &&
              new RegExp(`^${words.join("[^/]*")}${inside ? "/.+" : ""}$`).test(
                fixed ? path : basename(path),
              ),
          };
        });
    return [
      ...read(join(shared, "info/exclude")),
      ...read(join(top, ".gitignore")),
    ];
  }
  function ignores(
    rules: ReturnType<typeof rulesOf>,
    path: string,
    isFolder = false,
  ) {
    const parts = path.split("/");
    // Nothing in an ignored folder comes back.
    return parts.some((_, i) => {
      const part = parts.slice(0, i + 1).join("/");
      const inner = i + 1 < parts.length || isFolder;
      return !!rules.findLast((rule) => rule.fits(part, inner))?.ignores;
    });
  }
  // The files that Git does not follow.
  function others(cwd: string) {
    const { top, shared, place } = withFiles(cwd);
    const rules = rulesOf(top, shared);
    const found: { path: string; ignored: boolean }[] = [];
    let partial = false;
    const walk = (folder: string) => {
      let entries;
      try {
        entries = readdirSync(join(top, folder), { withFileTypes: true });
      } catch {
        partial = true;
        return;
      }
      for (const entry of entries) {
        const path = folder + entry.name;
        if (path === ".git") continue;
        if (path !== ".gitignore" && entry.name === ".gitignore")
          unknown("a .gitignore in a folder");
        if (!entry.isDirectory()) {
          if (!place.index.has(path))
            found.push({ path, ignored: ignores(rules, path) });
          // Another repository counts as one.
        } else if (existsSync(join(top, path, ".git")))
          found.push({
            path: path + "/",
            ignored: ignores(rules, path, true),
          });
        else walk(path + "/");
      }
    };
    walk("");
    found.sort((a, b) => byName(a.path, b.path));
    return { found, partial, rules, top };
  }
  const newFiles = (cwd: string) =>
    others(cwd).found.flatMap((f) => (f.ignored ? [] : [f.path]));

  // The two letters of `status`, without the new files.
  function changesOf(cwd: string) {
    const { repo, place, top } = withFiles(cwd);
    const head = headOf(repo, place);
    const old: Tree = head ? treeOf(repo, head) : new Map();
    const paths = new Set([...old.keys(), ...place.index.keys()]);
    return [...paths].sort(byName).flatMap((path) => {
      const [was, next] = [old.get(path), place.index.get(path)];
      const now = next && readEntry(undefined, join(top, path));
      const letter = (from?: Entry, to?: Entry) =>
        same(from, to) ? " " : !from ? "A" : !to ? "D" : "M";
      const row = letter(was, next) + letter(next, now);
      return row === "  " ? [] : [{ row, path }];
    });
  }

  // What Git compares for `diff` with a commit: the files that it follows.
  function since(cwd: string, commit: string, to?: string) {
    if (!isInside(cwd)) throw failed(129);
    const found = to ? find(cwd) : withFiles(cwd);
    const { repo } = found;
    const old = treeOf(repo, idOf(found, commit));
    const last = to ? treeOf(repo, idOf(found, to)) : undefined;
    const { index } = last ? { index: last } : withFiles(cwd).place;
    const paths = new Set([...old.keys(), ...index.keys()]);
    return [...paths].sort(byName).flatMap((path) => {
      const was = old.get(path);
      const now = last
        ? last.get(path)
        : index.has(path)
          ? readEntry(repo, join(withFiles(cwd).top, path))
          : undefined;
      if (same(was, now)) return [];
      return [{ path, was, now, status: !was ? "A" : !now ? "D" : "M" }];
    });
  }
  function countLines(repo: Repository, was?: Entry, now?: Entry) {
    const [a, b] = [was, now].map((entry) =>
      (entry ? repo.texts.get(entry.id)! : Buffer.alloc(0)).toString(),
    );
    if ((a + b).includes("\0")) return {};
    const [x, y] = [a, b].map((text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []);
    // The longest common part.
    let row = y.map(() => 0);
    for (const line of x) {
      const next: number[] = [];
      y.forEach((other, j) => {
        next[j] =
          line === other
            ? (row[j - 1] ?? 0) + 1
            : Math.max(row[j], next[j - 1] ?? 0);
      });
      row = next;
    }
    const common = row.at(-1) ?? 0;
    return { added: y.length - common, removed: x.length - common };
  }

  // One question is one process of Git.
  async function ask<T>(
    name: string,
    cwd: string,
    answer: () => T,
  ): Promise<T> {
    asked.push({ name, cwd, args });
    for (const step of [...before]) await step(name, cwd);
    // As Node, when the folder where Git must start is gone.
    if (!existsSync(cwd)) throw failed("not installed");
    return answer();
  }

  function remoteOf(cwd: string) {
    const { repo } = find(cwd);
    if (!repo.origin)
      throw fatal("'origin' does not appear to be a git repository");
    if (!repo.remote || !existsSync(repo.remote))
      throw fatal("Could not read from remote repository.");
    return { repo, remote: find(repo.remote).repo };
  }
  function copyObjects(from: Objects, to: Objects) {
    for (const [id, text] of from.texts) to.texts.set(id, text);
    for (const [id, tree] of from.trees) to.trees.set(id, tree);
    for (const [id, commit] of from.commits) to.commits.set(id, commit);
  }
  function fetchBranch(cwd: string, branch: string) {
    const { repo, remote } = remoteOf(cwd);
    const id = remote.refs.get(heads + branch);
    if (!id) throw fatal(`couldn't find remote ref refs/heads/${branch}`);
    copyObjects(remote, repo);
    repo.refs.set(remotes + branch, id);
  }

  // The place that has this private Git folder, also when its files are gone.
  function placeIn(root: string, folder: string) {
    const { repo, shared } = find(root);
    const name =
      realpathSync(folder) === realpathSync(shared) ? null : basename(folder);
    const place = repo.places.find((p) => p.name === name);
    if (!place) throw fatal(`not a git repository: '${folder}'`);
    return { repo, place };
  }

  const pathOf = (shared: string, { name }: Place) =>
    name === null
      ? dirname(shared)
      : dirname(
          readFileSync(
            join(shared, "worktrees", name, "gitdir"),
            "utf8",
          ).trim(),
        );

  function removePlace(cwd: string, path: string, force: boolean) {
    const { repo, shared } = find(cwd);
    const place = repo.places.find(
      (p) => p.name !== null && pathOf(shared, p) === path,
    );
    if (!place) throw fatal(`'${path}' is not a working tree`);
    if (place.locked) throw fatal("cannot remove a locked working tree");
    if (existsSync(path)) {
      if (!force && (changesOf(path).length || newFiles(path).length))
        throw fatal(`'${path}' contains modified or untracked files`);
      rmSync(path, { recursive: true });
    }
    rmSync(join(shared, "worktrees", place.name!), { recursive: true });
    repo.places.splice(repo.places.indexOf(place), 1);
  }

  const quoted = (path: string) => {
    if (/[^\x20-\x7e]|["\\]/.test(path)) unknown(`how Git writes ${path}`);
    return path.includes(" ") ? `"${path}"` : path;
  };

  const answers: Git = {
    sharedFolder: (cwd) => ask("sharedFolder", cwd, () => find(cwd).shared),
    sharedFolderOf: (cwd) => ask("sharedFolderOf", cwd, () => find(cwd).shared),
    checkoutOf: (cwd) =>
      ask("checkoutOf", cwd, () => {
        const { top, folder, shared } = withFiles(cwd);
        return { top, folder, shared };
      }),
    originUrl: (cwd) =>
      ask("originUrl", cwd, () => {
        const { origin } = find(cwd).repo;
        if (origin === undefined) throw failed(2);
        return origin;
      }),
    worktrees: (cwd) =>
      ask("worktrees", cwd, () => {
        const { repo, shared } = find(cwd);
        const rows = repo.places
          .filter((place) => place.name || !repo.bare)
          .map((place) => ({ place, path: pathOf(shared, place) }))
          .sort(
            (a, b) =>
              Number(!!a.place.name) - Number(!!b.place.name) ||
              byName(a.path, b.path),
          );
        const list: Worktrees = new Map();
        for (const { place, path } of rows)
          list.set(path, {
            branch: "branch" in place.head ? place.head.branch : "",
            head: headOf(repo, place) ?? "0".repeat(40),
            main: place.name === null,
            locked: place.locked,
          });
        return list;
      }),

    defaultBranch: (cwd) =>
      ask("defaultBranch", cwd, () => {
        const { fallback } = find(cwd).repo;
        return fallback ? "origin/" + fallback : null;
      }).catch((error) => {
        if (error.code === 1) return null;
        throw error;
      }),
    localDefault: (cwd) =>
      ask("localDefault", cwd, () => {
        const { places, refs } = find(cwd).repo;
        const named = ["main", "master"].find((n) => refs.has(heads + n));
        const main = places.find((p) => p.name === null);
        return (
          named ??
          (main && "branch" in main.head ? main.head.branch : undefined)
        );
      }),
    refs: (cwd, names) =>
      ask("refs", cwd, () => {
        const { repo } = find(cwd);
        return new Map(
          refsIn(repo, "refs")
            .filter(([ref]) => names.some((n) => ref === n || isBelow(ref, n)))
            .map(([ref, commit]) => [
              ref,
              {
                commit,
                to: ref === remotes + "HEAD" ? remotes + repo.fallback : "",
              },
            ]),
        );
      }),
    originBranches: (cwd) =>
      ask("originBranches", cwd, () =>
        refsIn(find(cwd).repo, "refs/remotes/origin")
          .map(([ref, id]) => `${id} ${ref}`)
          .join("\n"),
      ),
    originCommits: (cwd, names) =>
      ask("originCommits", cwd, () => {
        const { refs } = find(cwd).repo;
        return new Map(
          names.flatMap((name) => {
            const id = refs.get(remotes + name);
            return id ? [[name, id] as const] : [];
          }),
        );
      }),
    branchesOf: (cwd, name) =>
      ask("branchesOf", cwd, () =>
        refsIn(find(cwd).repo, "refs/heads")
          .map(([ref]) => ref.slice(heads.length))
          .filter((branch) => isNumbered(name, branch)),
      ),
    head: (cwd) => ask("head", cwd, () => idOf(find(cwd), "HEAD")),
    commitAt: (cwd, ref) => ask("commitAt", cwd, () => idOf(find(cwd), ref)),
    contains: (cwd, branch, commit) =>
      ask("contains", cwd, () => {
        const found = find(cwd);
        const all = history(found.repo, idOf(found, branch));
        if (!all.has(idOf(found, commit))) throw failed(1);
      }).then(
        () => true,
        () => false,
      ),
    beyondRef: (cwd, head, ref) =>
      ask("beyondRef", cwd, () => {
        const found = find(cwd);
        const id = idOf(found, head);
        return history(found.repo, idOf(found, ref)).has(id) ? "" : id;
      }),
    beyondOrigin: (cwd, head) =>
      ask("beyondOrigin", cwd, () => {
        const found = find(cwd);
        const id = idOf(found, head);
        const all = history(found.repo, ...tips(found.repo, remotes));
        return all.has(id) ? "" : id;
      }),
    countBeyondOrigin: (cwd, head) =>
      ask("countBeyondOrigin", cwd, () =>
        countBeyond(cwd, head, "--remotes=origin"),
      ),

    remoteDefault: (cwd) =>
      ask("remoteDefault", cwd, () => {
        const { head } = remoteOf(cwd).remote.places[0];
        return "branch" in head ? head.branch : undefined;
      }),
    fetchBranch: (cwd, branch) =>
      ask("fetchBranch", cwd, () => fetchBranch(cwd, branch)),
    refreshBranch: (cwd, branch) =>
      ask("refreshBranch", cwd, () => fetchBranch(cwd, branch)),

    uncommitted: (cwd) =>
      ask("uncommitted", cwd, () => {
        const changed = changesOf(cwd);
        // Git would show the two as one file that moved.
        if (["A", "D"].every((x) => changed.some(({ row }) => row[0] === x)))
          unknown("whether Git takes a new file for one that moved");
        const { index } = find(cwd).place;
        // A folder without a file that Git follows is one row.
        const created = newFiles(cwd).map((path) => {
          const parts = path.split("/");
          const depth = parts.findIndex((_, i) => {
            const start = parts.slice(0, i + 1).join("/") + "/";
            return (
              i + 1 < parts.length &&
              ![...index.keys()].some((name) => name.startsWith(start))
            );
          });
          return depth < 0 ? path : parts.slice(0, depth + 1).join("/") + "/";
        });
        return [
          ...changed.map(({ row, path }) => row + " " + quoted(path)),
          ...[...new Set(created)].map((path) => "?? " + quoted(path)),
        ]
          .join("\n")
          .trim();
      }),
    uncommittedFiles: (cwd) =>
      ask("uncommittedFiles", cwd, () => [
        ...changesOf(cwd).map(({ path }) => path),
        ...newFiles(cwd),
      ]),

    entries: (cwd, at) => ask("entries", cwd, () => entriesAt(cwd, at)),
    entryNames: (cwd, at) =>
      ask("entryNames", cwd, () => entriesAt(cwd, at).map(({ name }) => name)),
    filesAt: async (cwd, commit, paths) =>
      !paths.length
        ? []
        : ask("filesAt", cwd, () => {
            const found = find(cwd);
            const files = treeOf(found.repo, idOf(found, commit));
            return [...files.keys()]
              .filter((path) => paths.includes(path))
              .sort(byName);
          }),
    isIgnored: (cwd, path) =>
      ask("isIgnored", cwd, () => {
        const { top, shared } = withFiles(cwd);
        const place = relative(top, join(realpathSync(cwd), path));
        return ignores(rulesOf(top, shared), place);
      }).catch((error) => {
        if (error.code === 1) return false;
        throw error;
      }),
    excludeFile: (cwd) =>
      ask("excludeFile", cwd, () => join(find(cwd).shared, "info/exclude")),
    ignoredIn: (cwd, folder) =>
      ask("ignoredIn", cwd, () =>
        others(cwd).found.flatMap(({ path, ignored }) =>
          ignored && path.startsWith(folder + "/") ? [path] : [],
        ),
      ),
    ignoredOutside: (cwd, folder) =>
      ask("ignoredOutside", cwd, () => {
        const { found, rules } = others(cwd);
        const { index } = find(cwd).place;
        const paths = found.flatMap(({ path, ignored }) => {
          if (!ignored || path.startsWith(folder + "/")) return [];
          const parts = path.split("/");
          for (let i = 1; i < parts.length; i++) {
            const start = parts.slice(0, i).join("/");
            const within = (name: string) => name.startsWith(start + "/");
            if ([...index.keys()].some(within)) continue;
            // Git shows a new folder only when it ignores all that is in it.
            const all =
              ignores(rules, start, true) ||
              found.every((f) => !within(f.path) || f.ignored);
            return all ? [start + "/"] : [];
          }
          return [path];
        });
        return [...new Set(paths)];
      }),
    keepText(cwd, text) {
      asked.push({ name: "keepText", cwd });
      for (const step of before) step("keepText", cwd);
      const { repo } = find(cwd);
      const content = Buffer.from(text);
      repo.texts.set(textId(content), content);
      return textId(content);
    },

    topFolder: (cwd) => ask("topFolder", cwd, () => withFiles(cwd).top),
    mergeBase: (cwd, ref, head = "HEAD") =>
      ask("mergeBase", cwd, () => {
        const found = find(cwd);
        const [a, b] = [head, ref].map((name) => idOf(found, name));
        const base = commonOf(found.repo, a, b);
        if (!base) throw failed(1);
        return base;
      }),
    changedSince: (cwd, commit) =>
      ask("changedSince", cwd, () => since(cwd, commit).map((f) => f.path)),
    statusSince: (cwd, commit, to) =>
      ask("statusSince", cwd, () =>
        since(cwd, commit, to).map(({ status, path }) => ({ status, path })),
      ),
    linesSince: (cwd, commit, to) =>
      ask("linesSince", cwd, () => {
        const changed = since(cwd, commit, to);
        const { repo } = find(cwd);
        return new Map(
          changed.map(({ path, was, now }) => [
            path,
            countLines(repo, was, now),
          ]),
        );
      }),
    untracked: (cwd) => ask("untracked", cwd, () => newFiles(cwd)),
    replacedIn: (cwd) =>
      ask("replacedIn", cwd, () => unknown("which lines a change replaces")),
    blame: (cwd) => ask("blame", cwd, () => unknown("who wrote a line")),
    mainline: (cwd, branch) =>
      ask("mainline", cwd, () => {
        const found = find(cwd);
        const rows = [];
        let id: string | undefined = idOf(found, branch);
        while (id) {
          const { message = "", parents } = commitOf(found.repo, id);
          rows.push({ id, title: message.split("\n")[0] });
          id = parents.at(0);
        }
        return rows;
      }),
    after: (cwd, from, to) =>
      ask("after", cwd, () => {
        const found = find(cwd);
        const [a, b] = [from, to].map((name) => idOf(found, name));
        const before = history(found.repo, a);
        return new Set(
          [...history(found.repo, b)].filter(
            (id) => !before.has(id) && history(found.repo, id).has(a),
          ),
        );
      }),
    commitsBetween: (cwd, from, to) =>
      ask("commitsBetween", cwd, () => {
        const found = find(cwd);
        const [a, b] = [from, to].map((name) => idOf(found, name));
        const before = history(found.repo, a);
        const between = [...history(found.repo, b)].filter(
          (id) => !before.has(id),
        );
        if (between.some((id) => commitOf(found.repo, id).parents.length > 1))
          unknown("the order of the commits of a merge");
        return between.map((id) => ({
          id,
          title: (commitOf(found.repo, id).message ?? "").split("\n")[0],
        }));
      }),
    sizeOf: (cwd, commit) =>
      ask("sizeOf", cwd, () => {
        const found = find(cwd);
        const { repo } = found;
        const id = idOf(found, commit);
        const [parent] = commitOf(repo, id).parents;
        const now = treeOf(repo, id);
        const old: Tree = parent ? treeOf(repo, parent) : new Map();
        const sizes = [...new Set([...old.keys(), ...now.keys()])]
          .filter((path) => !same(old.get(path), now.get(path)))
          .map((path) => countLines(repo, old.get(path), now.get(path)));
        return {
          id,
          lines: sizes.reduce(
            (sum, { added = 0, removed = 0 }) => sum + added + removed,
            0,
          ),
        };
      }),
    patchSince: (cwd) =>
      ask("patchSince", cwd, () => unknown("how Git writes a patch")),
    patchOfNew: (cwd) =>
      ask("patchOfNew", cwd, () => unknown("how Git writes a patch")),

    statusOf: (cwd) =>
      ask("statusOf", cwd, () => {
        const changed = changesOf(cwd).map(({ row, path }) => row + " " + path);
        const { partial } = others(cwd);
        const created = newFiles(cwd).map((path) => "?? " + path);
        return { files: [...changed, ...created], partial };
      }),
    placeOf: (cwd) =>
      ask("placeOf", cwd, () => {
        const found = withFiles(cwd);
        const { top, folder } = found;
        return { top, folder, head: idOf(found, "HEAD") };
      }),
    movedAt: (cwd) =>
      ask("movedAt", cwd, () => {
        const found = find(cwd);
        idOf(found, "HEAD");
        return found.place.moves.at(0)?.at;
      }),
    committedAt: (cwd, commit) =>
      ask("committedAt", cwd, () => {
        const found = find(cwd);
        return commitOf(found.repo, idOf(found, commit)).at;
      }),
    indexed: (cwd) =>
      ask("indexed", cwd, () =>
        [...find(cwd).place.index]
          .sort(([a], [b]) => byName(a, b))
          .map(([name, { mode }]) => ({ tag: "H", mode, name })),
      ),
    history: (root, folder) =>
      ask("history", root, () =>
        placeIn(root, folder).place.moves.map(({ commit }) => commit),
      ),
    branchHistory: (root) =>
      ask("branchHistory", root, () => [...find(root).repo.past.values()]).then(
        (past) => past.flat(),
      ),
    lostWith: (root, folder, commits, except) =>
      ask("lostWith", root, () => {
        const { repo } = placeIn(root, folder);
        const all = tips(repo, "refs/heads", "refs/tags", "refs/remotes");
        const stay = history(repo, ...all, ...except);
        return [...history(repo, ...commits)]
          .filter((id) => !stay.has(id))
          .sort((a, b) => commitOf(repo, b).at - commitOf(repo, a).at);
      }),
    hasStaged: (root, folder) =>
      ask("hasStaged", root, () => {
        const { repo, place } = placeIn(root, folder);
        const old = treeOf(repo, headOf(repo, place)!);
        return [...new Set([...old.keys(), ...place.index.keys()])].some(
          (path) => !same(old.get(path), place.index.get(path)),
        );
      }),
    countBeyond: (root, head, except) =>
      ask("countBeyond", root, () => countBeyond(root, head, except)),
    tipOf: (root, ref) => ask("tipOf", root, () => idOf(find(root), ref)),
    originBranchesWith: (root, commit) =>
      ask("originBranchesWith", root, () => {
        const found = find(root);
        const id = idOf(found, commit);
        return refsIn(found.repo, remotes)
          .filter(([, tip]) => history(found.repo, tip).has(id))
          .map(([ref, tip]) => ({ tip, branch: ref.slice(remotes.length) }));
      }),
    upstreams: (root) =>
      ask("upstreams", root, () => {
        const { repo } = find(root);
        return new Map(
          refsIn(repo, "refs/heads").map(([ref]) => {
            const branch = ref.slice(heads.length);
            return [branch, repo.upstreams.get(branch) ?? ""];
          }),
        );
      }),
    moduleHistory: (module) =>
      ask("moduleHistory", module, () => unknown("submodules")),
    moduleCommits: (module) =>
      ask("moduleCommits", module, () => unknown("submodules")),
    removeWorktree: (root, path) =>
      ask("removeWorktree", root, () => removePlace(root, path, false)),

    fetchCommit: (store, root, commit) =>
      ask("fetchCommit", root, () => {
        const { remote } = remoteOf(root);
        if (!remote.commits.has(commit)) throw Error("git fetch failed");
        copyObjects(remote, stores.get(store) ?? find(dirname(store)).repo);
      }),
    openStore,
  };
  const git = Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      (...given: unknown[]) => {
        args = given;
        try {
          return (answer as (...given: unknown[]) => unknown)(...given);
        } finally {
          args = undefined;
        }
      },
    ]),
  ) as unknown as Git;

  function countBeyond(cwd: string, head: string, except: string) {
    const found = find(cwd);
    const stay = history(
      found.repo,
      ...(except === "--remotes=origin"
        ? tips(found.repo, remotes)
        : [idOf(found, except)]),
    );
    const all = history(found.repo, idOf(found, head));
    return [...all].filter((id) => !stay.has(id)).length;
  }
  function entriesAt(cwd: string, at: string) {
    const found = find(cwd);
    const [name, folder = ""] = at.split(":");
    const start = folder && folder + "/";
    const entries = new Map<string, string>();
    for (const path of treeOf(found.repo, idOf(found, name)).keys()) {
      if (!path.startsWith(start)) continue;
      const [first, ...rest] = path.slice(start.length).split("/");
      entries.set(first, rest.length ? "tree" : "blob");
    }
    if (folder && !entries.size) throw fatal("Not a valid object name " + at);
    return [...entries]
      .map(([name, type]) => ({ type, name }))
      .sort((a, b) => byName(a.name, b.name));
  }

  // Merges whole files. It does not know how Git joins two changes of one file. A file in
  // conflict has the text of the first side, and Git writes both.
  function openStore(root: string, path: string): Store {
    const store = {
      texts: new Map(),
      trees: new Map(),
      commits: new Map(),
      root,
    };
    // A command of a store only says that it failed.
    const storeError = (name: string, error: { code?: unknown }) =>
      error.code === "ENOENT" ? error : Error(`git ${name} failed`);
    const inStore = <T>(
      name: string,
      answer: (all: Objects) => T,
      cwd = root,
      // What exit code 1 means, for a command where it is an answer.
      one?: T,
    ) =>
      ask("store." + name, cwd, () => {
        const { repo } = find(root);
        const join = <V>(a: Map<string, V>, b: Map<string, V>) =>
          new Map([...a, ...b]);
        return answer({
          texts: join(repo.texts, store.texts),
          trees: join(repo.trees, store.trees),
          commits: join(repo.commits, store.commits),
        });
      }).catch((error) => {
        if (error.code === 1 && one !== undefined) return one;
        throw storeError(name, error);
      });
    // Code 1 is a conflict, but a Git that only fails with it gives no tree.
    const emptyMerge = { tree: undefined as unknown as string, paths: [] };
    const none: Programs = {
      ...{ filters: new Set(), drivers: new Set(), driver: undefined, env: {} },
    };
    const programs = (cwd: string) =>
      inStore("programs", () => (find(cwd), none), cwd, none);
    return {
      // It asks nothing about `root`.
      create: () =>
        ask("store.create", path, () => {
          mkdirSync(join(path, "objects/info"), { recursive: true });
          stores.set(path, store);
          return { code: 0, stdout: "" };
        }).catch((error) => {
          throw storeError("create", error);
        }),
      objects: () =>
        inStore("objects", () => join(find(root).shared, "objects") + "\n"),
      programs,
      has: (commit) => inStore("has", (all) => void commitOf(all, commit)),
      rootHas: (commit) =>
        inStore("rootHas", () => void commitOf(find(root).repo, commit)),
      contains: (commit, older) =>
        inStore(
          "contains",
          (all) => {
            commitOf(all, older);
            return history(all, commit).has(older);
          },
          root,
          false,
        ),
      commitTree: (tree, ...parents) =>
        inStore("commitTree", (all) => {
          if (!all.trees.has(tree)) throw Error();
          const id = sha("store", tree, ...parents);
          store.commits.set(id, { tree, parents, at: 1 });
          return id;
        }),
      merge: (_base, a, b, ours = false) =>
        inStore(
          "merge",
          (all) => {
            const common = commonOf(all, a, b);
            if (!common) return unknown("a merge without a common commit");
            const [old, mine, other] = [common, a, b].map((c) =>
              treeOf(all, c),
            );
            const merged: Tree = new Map();
            const conflicts: string[] = [];
            const files = new Set([
              ...old.keys(),
              ...mine.keys(),
              ...other.keys(),
            ]);
            for (const file of files) {
              const [o, x, y] = [old, mine, other].map((t) => t.get(file));
              if (!same(x, y) && !same(o, x) && !same(o, y)) {
                // Two new files always conflict, whatever their lines.
                if (o || ours) unknown(`how Git merges two changes of ${file}`);
                conflicts.push(file);
              }
              const entry = same(o, x) ? y : x;
              if (entry) merged.set(file, entry);
            }
            for (const file of merged.keys())
              for (let dir = dirname(file); dir !== "."; dir = dirname(dir))
                if (merged.has(dir)) unknown("a file that is also a folder");
            return { tree: keepTree(store, merged), paths: conflicts };
          },
          root,
          emptyMerge,
        ),
      changed: (a, b) =>
        inStore("changed", (all) => {
          const [x, y] = [treeOf(all, a), treeOf(all, b)];
          return [...new Set([...x.keys(), ...y.keys()])]
            .filter((path) => !same(x.get(path), y.get(path)))
            .sort(byName);
        }),
      mergeAttributes: () =>
        inStore("mergeAttributes", () => unknown("attributes")),
      locate: (cwd) =>
        inStore(
          "locate",
          (all) => {
            const found = find(cwd);
            const head = idOf(found, "HEAD");
            const headTree = commitOf(all, head).tree;
            return { folder: found.folder, head, headTree };
          },
          cwd,
        ),
      withIndex(cwd) {
        // Read when Git would read the copy.
        let copy: Tree | undefined;
        const index = () => (copy ??= new Map(find(cwd).place.index));
        return {
          changed: () =>
            inStore(
              "index.changed",
              () => {
                const { top } = withFiles(cwd);
                const changed = [...index()].flatMap(([path, entry]) =>
                  same(readEntry(undefined, join(top, path)), entry)
                    ? []
                    : [path],
                );
                return [...newFiles(cwd), ...changed];
              },
              cwd,
            ),
          isMerging: () => inStore("index.isMerging", () => false, cwd),
          filterAttributes: () =>
            inStore("index.filterAttributes", () => unknown("filters"), cwd),
          recorded: () =>
            inStore("index.recorded", () => unknown("filters"), cwd),
          update: (paths) =>
            inStore(
              "index.update",
              () => {
                const { top } = withFiles(cwd);
                for (const path of paths) {
                  const entry = readEntry(store, join(top, path));
                  if (entry) index().set(path, entry);
                  else index().delete(path);
                }
              },
              cwd,
            ),
          writeTree: () =>
            inStore("index.writeTree", () => keepTree(store, index()), cwd),
        };
      },
    };
  }

  const start = (top: string, folder: string) => {
    mkdirSync(folder, { recursive: true });
    if (top !== dirname(folder) && top !== folder)
      writeFileSync(join(top, ".git"), `gitdir: ${folder}\n`);
    writeIndex(folder, new Map());
  };
  // Changes the files and the index to those of a commit. Like Git, it refuses to lose a
  // change.
  function show(cwd: string, id: string, force = false) {
    const { repo, place, top, folder } = withFiles(cwd);
    const next = treeOf(repo, id);
    if (!force) {
      const moved = new Set(
        [...place.index.keys(), ...next.keys()].filter(
          (path) => !same(place.index.get(path), next.get(path)),
        ),
      );
      if (
        [...changesOf(cwd).map((c) => c.path), ...newFiles(cwd)].some((path) =>
          moved.has(path),
        )
      )
        throw fatal("Your local changes would be overwritten by checkout");
    }
    const kept = new Map(next);
    if (!force)
      for (const { path } of changesOf(cwd)) {
        const entry = place.index.get(path);
        if (entry) kept.set(path, entry);
        else kept.delete(path);
      }
    if (force) writeFiles(repo, top, place.index, next);
    else {
      const changed = new Set(changesOf(cwd).map((c) => c.path));
      const only = (tree: Tree) =>
        new Map([...tree].filter(([path]) => !changed.has(path)));
      writeFiles(repo, top, only(place.index), only(next));
    }
    place.index = kept;
    writeIndex(folder, kept);
  }
  function mustBeFree(repo: Repository, branch: string) {
    if (repo.places.some((p) => "branch" in p.head && p.head.branch === branch))
      throw fatal(`'${branch}' is already used by worktree`);
  }
  function createBranch(cwd: string, name: string, from = "HEAD") {
    const found = find(cwd);
    if (found.repo.refs.has(heads + name))
      throw fatal(`a branch named '${name}' already exists`);
    const id = idOf(found, from);
    moveRef(found.repo, heads + name, id);
    // Git follows the branch of origin where a new one starts.
    const upstream = from.match(/^(?:refs\/remotes\/)?origin\/(.+)$/)?.[1];
    if (upstream && upstream !== "HEAD")
      found.repo.upstreams.set(name, upstream);
    return id;
  }

  const author: Author = {
    init(path, origin) {
      mkdirSync(path, { recursive: true });
      const top = realpathSync(path);
      const folder = join(top, ".git");
      const id = "repository " + ++made;
      known.set(id, {
        ...{ id, origin, refs: new Map(), upstreams: new Map() },
        ...{ texts: new Map(), trees: new Map(), commits: new Map() },
        past: new Map(),
        places: [
          {
            ...{ name: null, head: { branch: "main" }, index: new Map() },
            ...{ moves: [], locked: false },
          },
        ],
      });
      start(top, folder);
      mkdirSync(join(folder, "info"));
      writeFileSync(join(folder, "info/exclude"), "# The rules of this Mac.\n");
      mkdirSync(join(folder, "objects"));
      writeFileSync(join(folder, "repository"), id);
    },
    add(cwd, ...paths) {
      const { repo, place, top, folder } = withFiles(cwd);
      const named = paths.map((path) => relative(top, resolve(cwd, path)));
      const wanted = (path: string) =>
        !paths.length ||
        named.some((name) => path === name || path.startsWith(name + sep));
      for (const path of [...place.index.keys(), ...newFiles(cwd)]) {
        if (!wanted(path)) continue;
        const entry = readEntry(repo, join(top, path));
        if (entry) place.index.set(path, entry);
        else place.index.delete(path);
      }
      writeIndex(folder, place.index);
    },
    commit(cwd, message = "Work", at = later()) {
      const { repo, place } = withFiles(cwd);
      const tree = keepTree(repo, place.index);
      const parent = headOf(repo, place);
      const id = sha("commit", tree, parent ?? "", message, String(++made));
      const parents = parent ? [parent] : [];
      repo.commits.set(id, { tree, parents, at, message });
      moveHead(repo, place, id, at);
      return id;
    },
    commitOn(cwd, name, message = "Work") {
      const found = find(cwd);
      const { repo } = found;
      const parent = idOf(found, name);
      const { tree } = commitOf(repo, parent);
      const id = sha("commit", tree, parent, message, String(++made));
      repo.commits.set(id, { tree, parents: [parent], at: later(), message });
      return id;
    },
    id: (cwd, name = "HEAD") => idOf(find(cwd), name),
    commits(cwd) {
      const { repo } = find(cwd);
      return [...history(repo, ...repo.refs.values())].sort();
    },
    branchOf(cwd) {
      const { head } = find(cwd).place;
      return "branch" in head ? head.branch : "";
    },
    setRef(cwd, ref, commit) {
      const found = find(cwd);
      moveRef(found.repo, ref, idOf(found, commit));
    },
    deleteRef(cwd, ref) {
      const { repo } = find(cwd);
      repo.refs.delete(ref);
      repo.past.delete(ref);
    },
    setOrigin(cwd, url) {
      const { repo } = find(cwd);
      repo.origin = url ?? undefined;
      if (url !== null) return;
      delete repo.fallback;
      repo.upstreams.clear();
      for (const [ref] of refsIn(repo, remotes)) repo.refs.delete(ref);
    },
    setDefault(cwd, branch) {
      find(cwd).repo.fallback = branch ?? undefined;
    },
    connect(cwd, remote) {
      find(cwd).repo.remote = remote ?? undefined;
    },
    fetch(cwd) {
      const { remote } = remoteOf(cwd);
      for (const [ref] of refsIn(remote, "refs/heads"))
        fetchBranch(cwd, ref.slice(heads.length));
    },
    addWorktree(cwd, path, on) {
      const { repo, shared } = find(cwd);
      if (existsSync(path) && readdirSync(path).length)
        throw fatal(`'${path}' already exists`);
      let id: string;
      let head: Place["head"];
      if (typeof on === "string") {
        mustBeFree(repo, on);
        id = idOf(find(cwd), heads + on);
        head = { branch: on };
      } else if ("create" in on) {
        id = createBranch(cwd, on.create, on.from);
        head = { branch: on.create };
      } else {
        id = idOf(find(cwd), on.detach);
        head = { commit: id };
      }
      mkdirSync(path, { recursive: true });
      const top = realpathSync(path);
      let name = basename(top);
      for (let n = 1; repo.places.some((p) => p.name === name); n++)
        name = basename(top) + n;
      const folder = join(shared, "worktrees", name);
      const moves = [{ commit: id, at: later() }];
      repo.places.push({ name, head, index: new Map(), moves, locked: false });
      start(top, folder);
      writeFileSync(join(folder, "gitdir"), join(top, ".git\n"));
      show(top, id, true);
    },
    cloneBare(from, path) {
      author.init(path);
      const id = readFileSync(join(path, ".git/repository"), "utf8");
      rmSync(join(path, ".git"), { recursive: true });
      const source = find(from).repo;
      const repo = known.get(id)!;
      copyObjects(source, repo);
      for (const [ref, commit] of refsIn(source, "refs/heads"))
        repo.refs.set(ref, commit);
      Object.assign(repo, { bare: true, origin: from, remote: from });
      start(path, path);
      writeFileSync(join(path, "repository"), id);
    },
    removeWorktree: (cwd, path) => removePlace(cwd, path, true),
    lock(cwd, path) {
      const { repo, shared } = find(cwd);
      repo.places.find((p) => pathOf(shared, p) === path)!.locked = true;
    },
    branch: (cwd, name, at) => void createBranch(cwd, name, at),
    renameBranch(cwd, name) {
      const { repo, place } = find(cwd);
      if ("commit" in place.head) throw fatal("cannot rename a detached HEAD");
      if (repo.refs.has(heads + name))
        throw fatal(`a branch named '${name}' already exists`);
      const old = place.head.branch;
      for (const map of [repo.refs, repo.past] as Map<string, unknown>[]) {
        map.set(heads + name, map.get(heads + old));
        map.delete(heads + old);
      }
      const upstream = repo.upstreams.get(old);
      if (upstream) repo.upstreams.set(name, upstream);
      repo.upstreams.delete(old);
      place.head = { branch: name };
    },
    checkout(cwd, to) {
      const found = find(cwd);
      const { repo, place } = found;
      let id: string;
      let head: Place["head"];
      if (typeof to === "string") {
        mustBeFree(repo, to);
        id = idOf(found, heads + to);
        head = { branch: to };
        show(cwd, id);
      } else if ("create" in to) {
        id = createBranch(cwd, to.create);
        head = { branch: to.create };
      } else {
        id = idOf(found, to.detach);
        head = { commit: id };
        show(cwd, id);
      }
      place.head = head;
      place.moves.unshift({ commit: id, at: later() });
    },
    reset(cwd, name) {
      const found = find(cwd);
      const id = idOf(found, name);
      show(cwd, id, true);
      moveHead(found.repo, found.place, id);
    },
    merge(cwd, name) {
      const { repo, place } = withFiles(cwd);
      const other = idOf(find(cwd), name);
      const { tree } = commitOf(repo, other);
      const parents = [headOf(repo, place)!, other];
      const id = sha("commit", tree, ...parents, String(++made));
      repo.commits.set(id, {
        ...{ tree, parents, at: later() },
        message: "Merge " + name,
      });
      show(cwd, id, true);
      moveHead(repo, place, id);
      return id;
    },
    textOf(cwd, id) {
      const text = find(cwd).repo.texts.get(id);
      if (!text) throw fatal("Not a valid object name " + id);
      return text.toString();
    },
  };

  // Runs a step before each question, until the answer of this is called.
  function onAsk(step: (name: string, cwd: string) => unknown) {
    before.add(step);
    return () => void before.delete(step);
  }
  return {
    ...author,
    git,
    // Every question since the start or the last call.
    asked: () => asked.splice(0),
    onAsk,
    // Makes these questions fail, or all of them, until the answer of this is called.
    fail: (how: Failure, ...names: (keyof Git)[]) =>
      onAsk((name) => {
        if (!names.length || (names as string[]).includes(name))
          throw failed(how);
      }),
  };
}

export type Repositories = ReturnType<typeof createRepositories>;

// Those of this test file. The services for tests read them.
export const memory = createRepositories();
