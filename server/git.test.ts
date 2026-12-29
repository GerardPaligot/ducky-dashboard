import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  createGit,
  realGit,
  type Git,
  type Programs,
  type Store,
} from "./git.ts";
import { ignoreSettings, realAuthor, run } from "./real-git.fixture.ts";
import { landingOf, writersOf } from "./suspects.ts";
import {
  createRepositories,
  type Author,
  type Failure,
} from "./repositories.fixture.ts";

// The settings of this Mac must not change an answer.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

type Files = Record<string, string | null>;

interface Side extends Author {
  git: Git;
  tmp: string;
  at: (...names: string[]) => string;
  // Writes these files. Null deletes one.
  write: (cwd: string, files: Files) => void;
  // Adds these files and commits them.
  save: (cwd: string, files?: Files, at?: number) => string;
}

// What the two sides were asked, so that no question is without a check.
const compared = new Set<string>();

const watch = <T extends object>(target: T, start = ""): T =>
  new Proxy(target, {
    get(from, name) {
      compared.add(start + String(name));
      return Reflect.get(from, name);
    },
  });

function open(author: Author, git: Git): Side {
  const tmp = folder("both");
  const at = (...names: string[]) => join(tmp, ...names);
  const write = (cwd: string, files: Files) => {
    for (const [name, text] of Object.entries(files)) {
      const path = join(cwd, name);
      if (text === null) rmSync(path, { recursive: true });
      else {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
      }
    }
  };
  return {
    ...author,
    ...{ git: watch(git), tmp, at, write },
    save(cwd, files = {}, time) {
      write(cwd, files);
      author.add(cwd);
      return author.commit(cwd, "Work", time);
    },
  };
}

const plain = (value: unknown): unknown =>
  value instanceof Map
    ? { map: [...value].map(plain) }
    : value instanceof Set
      ? { set: [...value] }
      : Array.isArray(value)
        ? value.map(plain)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value).map(([key, v]) => [key, plain(v)]),
            )
          : value;

// The answer, or how it failed.
const outcome = async (answer: () => unknown) => {
  try {
    return { answer: await answer() };
  } catch (error) {
    const { code, killed, signal } = error as Record<string, unknown>;
    return { failed: { code, killed, signal } };
  }
};

type Answers = Record<string, unknown>;

// Runs the same steps on both sides. Each commit has its own name in the answers, and
// the folder is the same.
function both(
  name: string,
  steps: (side: Side) => Promise<Answers>,
  // What must be there, so that two empty answers do not pass.
  check?: (answers: any) => void,
) {
  test(name, async () => {
    const memory = createRepositories();
    const answers = [];
    for (const side of [open(memory, memory.git), open(realAuthor, realGit)]) {
      const names = new Map<string, string>();
      const commit: Author["commit"] = (...args) => {
        const id = side.commit(...args);
        names.set(id, "commit " + (names.size + 1));
        return id;
      };
      const save: Side["save"] = (...args) => {
        const id = side.save(...args);
        names.set(id, "commit " + (names.size + 1));
        return id;
      };
      const found = await steps({ ...side, commit, save });
      const text = JSON.stringify(plain(found))
        .replaceAll(side.tmp, "TMP")
        .replace(/[0-9a-f]{40}/g, (id) => names.get(id) ?? id);
      // The order of a set says nothing.
      answers.push(
        JSON.parse(text, (key, v) => (key === "set" ? v.sort() : v)),
      );
    }
    const [ours, real] = answers;
    assert.deepEqual(ours, real);
    check?.(real);
  });
}

const url = "git@github.com:example/app.git";

// A project with origin, and a worktree on the branch topic.
function project(side: Side) {
  const [github, root, tree] = ["github", "app", "topic"].map((n) =>
    side.at(n),
  );
  side.init(github);
  side.save(github, {
    "one.txt": "one\ntwo\n",
    "deep/two.txt": "2\n",
    ".gitignore": "*.log\n/build/\nsecret.env\n",
  });
  side.init(root, url);
  side.connect(root, github);
  side.fetch(root);
  side.setDefault(root, "main");
  side.reset(root, "origin/main");
  side.addWorktree(root, tree, { create: "topic", from: "origin/main" });
  return { github, root, tree };
}

both("Where a checkout is", async (side) => {
  const { root, tree } = project(side);
  const { git } = side;
  mkdirSync(join(root, "deep/er"));
  const answers: Answers = {};
  for (const [name, cwd] of Object.entries({
    root,
    tree,
    inner: join(root, "deep/er"),
  }))
    answers[name] = {
      shared: await git.sharedFolder(cwd),
      sharedOf: await git.sharedFolderOf(cwd),
      checkout: await git.checkoutOf(cwd),
      top: await git.topFolder(cwd),
      place: await git.placeOf(cwd),
      exclude: await git.excludeFile(cwd),
      url: await git.originUrl(cwd),
      head: await git.head(cwd),
    };
  answers.inGit = await outcome(() => git.checkoutOf(join(root, ".git")));
  answers.gone = await outcome(() => git.head(join(root, "gone")));
  side.setOrigin(root, "https://example.com/other");
  answers.other = await git.originUrl(root);
  side.setOrigin(root, null);
  answers.none = await outcome(() => git.originUrl(root));
  answers.branches = await git.originBranches(root);
  answers.fallback = await git.defaultBranch(root);
  return answers;
});

both("The reason that a caller reads", async ({ at, git, init, tmp }) => {
  const said = (cwd: string) =>
    git.checkoutOf(cwd).then(
      () => "",
      ({ stderr }) =>
        /not a git repository|must be run in a work tree/.exec(stderr)?.[0],
    );
  init(at("app"));
  return { none: await said(tmp), inside: await said(at("app/.git")) };
});

both(
  "The worktrees",
  async (side) => {
    const { root, tree } = project(side);
    const { git } = side;
    const answers: Answers = { two: await git.worktrees(root) };
    side.addWorktree(root, side.at("zero"), { detach: "origin/main" });
    side.lock(root, side.at("zero"));
    side.save(tree, { "new.txt": "new\n" });
    side.renameBranch(tree, "other/name");
    answers.locked = await git.worktrees(tree);
    side.checkout(tree, { detach: "HEAD" });
    side.checkout(root, "other/name");
    side.branch(root, "spare", "origin/main");
    side.addWorktree(root, side.at("inner"), "spare");
    answers.moved = await git.worktrees(root);
    // By hand, as `git worktree list` still shows it.
    rmSync(side.at("inner"), { recursive: true });
    answers.gone = await git.worktrees(root);
    side.removeWorktree(root, tree);
    side.checkout(root, { create: "fresh" });
    answers.removed = await git.worktrees(root);
    side.init(side.at("empty"));
    answers.empty = await git.worktrees(side.at("empty"));
    return answers;
  },
  ({ moved }) => assert.equal(moved.map.length, 4),
);

both("What a test asks about a repository", async (side) => {
  const { github, root, tree } = project(side);
  const own = side.save(tree, { "new.txt": "new\n" });
  const answers: Answers = {
    branches: [side.branchOf(root), side.branchOf(tree)],
    commits: side.commits(root).length,
    has: side.commits(root).includes(own),
    text: side.textOf(root, side.git.keepText(root, "text\n")),
  };
  const alone = side.commitOn(root, "topic");
  answers.alone = [
    side.commits(root).includes(alone),
    await side.git.contains(root, alone, own),
    (await side.git.changedSince(tree, alone)).length,
  ];
  side.checkout(tree, { detach: "HEAD" });
  answers.detached = side.branchOf(tree);
  const [bare, inner] = [side.at("bare"), side.at("inner")];
  side.cloneBare(github, bare);
  side.addWorktree(bare, inner, { create: "inner" });
  answers.bare = {
    worktrees: await side.git.worktrees(inner),
    shared: await side.git.sharedFolder(inner),
    checkout: await side.git.checkoutOf(inner),
    noFiles: await outcome(() => side.git.checkoutOf(bare)),
  };
  return answers;
});

both(
  "The default branch of a folder without origin",
  async (side) => {
    const { git } = side;
    const root = side.at("app");
    side.init(root);
    const answers: Answers = { empty: await git.localDefault(root) };
    side.save(root, { "one.txt": "one\n" });
    side.addWorktree(root, side.at("tree"), { create: "topic" });
    answers.main = await git.localDefault(side.at("tree"));
    side.branch(root, "master");
    answers.both = await git.localDefault(root);
    side.checkout(root, "master");
    side.deleteRef(root, "refs/heads/main");
    answers.master = await git.localDefault(root);
    side.renameBranch(root, "trunk");
    answers.other = await git.localDefault(side.at("tree"));
    side.checkout(root, { detach: "HEAD" });
    answers.detached = await git.localDefault(root);
    return answers;
  },
  ({ main, master, other }) =>
    assert.deepEqual([main, master, other], ["main", "master", "trunk"]),
);

both(
  "The refs that exist, with their commit",
  async (side) => {
    const { git } = side;
    const { github, root } = project(side);
    const names = ["refs/remotes/origin/HEAD", "refs/heads/main"];
    const read = async (...names: string[]) => [
      ...(await git.refs(root, names)),
    ];
    side.branch(root, "ducky/one");
    side.branch(root, "ducky/two");
    const answers: Answers = {
      set: await read(...names, "refs/remotes/origin/main", "refs/heads/gone"),
      below: await read("refs/heads/ducky/"),
      // The name of a folder of branches is no branch.
      folder: await read("refs/heads/ducky"),
    };
    side.setDefault(root, null);
    answers.without = await read(...names);
    side.setDefault(root, "gone");
    answers.leadsNowhere = await read(...names);
    side.init(side.at("empty"));
    answers.empty = [...(await git.refs(side.at("empty"), names))];
    answers.nothing = await outcome(() => git.refs(github + "/no", names));
    return answers;
  },
  ({ below, folder, set }) =>
    assert.deepEqual(
      [below, folder, set].map((list) => (list as unknown[]).length),
      [2, 0, 3],
    ),
);

both("The branches, and what they have", async (side) => {
  const { github, root, tree } = project(side);
  const { git } = side;
  const first = side.id(root);
  const own = side.save(tree, { "new.txt": "new\n" });
  const last = side.save(tree, { "new.txt": "newer\n" });
  const answers: Answers = {};
  const read = async (name: string) => {
    answers[name] = {
      fallback: await git.defaultBranch(root),
      branches: await git.originBranches(root),
      commits: await git.originCommits(root, ["main", "topic", "gone"]),
      topic: await git.branchesOf(root, "topic"),
      gone: await git.branchesOf(root, "gone"),
      at: await git.commitAt(tree, "topic"),
      noCommit: await outcome(() => git.commitAt(root, "refs/heads/gone")),
      contains: [
        await git.contains(root, "topic", first),
        await git.contains(root, "origin/main", last),
        await git.contains(root, "origin/main", "f".repeat(40)),
      ],
      beyond: [
        await git.beyondRef(tree, last, "refs/remotes/origin/main"),
        await git.beyondRef(tree, first, "refs/remotes/origin/main"),
        await outcome(() => git.beyondRef(tree, last, "refs/remotes/gone")),
        await git.beyondOrigin(tree, last),
        await git.beyondOrigin(tree, first),
        await git.countBeyondOrigin(tree, last),
        await git.countBeyond(root, last, "refs/remotes/origin/main"),
        await git.countBeyond(root, last, "--remotes=origin"),
      ],
      tip: await outcome(() => git.tipOf(root, "refs/remotes/origin/main")),
      with: await git.originBranchesWith(root, own),
      withFirst: await git.originBranchesWith(root, first),
      upstreams: await git.upstreams(root),
      base: await git.mergeBase(tree, "origin/main"),
    };
  };
  await read("own");
  side.setRef(root, "refs/remotes/origin/topic", own);
  await read("pushed");
  side.save(github, { "late.txt": "late\n" });
  side.fetch(root);
  side.setRef(root, "refs/heads/spare", "origin/main");
  await read("fetched");
  answers.behind = await git.mergeBase(root, "origin/main");
  side.setDefault(root, null);
  side.deleteRef(root, "refs/remotes/origin/topic");
  await read("without");
  side.setDefault(root, "gone");
  answers.leadsNowhere = [
    await git.defaultBranch(root),
    await git.originBranches(root),
  ];
  // Another history has no common commit.
  side.init(side.at("other"));
  side.save(side.at("other"), { "one.txt": "other\n" });
  side.connect(root, side.at("other"));
  side.fetch(root);
  answers.apart = await outcome(() => git.mergeBase(root, "origin/main"));
  return answers;
});

both(
  "The local branches with a name, or with this name and a number",
  async (side) => {
    const { root, tree } = project(side);
    for (const end of ["-10", "-2", "-2-fix", "-2x", "-", "-x", "2", "-3/fix"])
      side.branch(root, "topic" + end);
    side.setRef(root, "refs/remotes/origin/topic-4", "origin/main");
    const { git } = side;
    return {
      all: await git.branchesOf(root, "topic"),
      // This name is free, and a branch is in a folder with it.
      folder: await git.branchesOf(root, "topic-3"),
      one: await git.branchesOf(tree, "topic-2"),
    };
  },
  (answers) =>
    assert.deepEqual(answers, {
      ...{
        all: ["topic", "topic-10", "topic-2"],
        folder: [],
        one: ["topic-2"],
      },
    }),
);

both("What origin has now", async (side) => {
  const { github, root } = project(side);
  const { git } = side;
  const answers: Answers = { name: await git.remoteDefault(root) };
  side.save(github, { "late.txt": "late\n" });
  answers.before = await git.originBranches(root);
  await git.fetchBranch(root, "main");
  answers.fetched = await git.originBranches(root);
  side.save(github, { "later.txt": "later\n" });
  await git.refreshBranch(root, "main");
  answers.refreshed = await git.originBranches(root);
  for (const get of [git.fetchBranch, git.refreshBranch])
    answers[get === git.fetchBranch ? "noBranch" : "noBranchLater"] =
      await outcome(() => get(root, "gone"));
  side.checkout(github, { create: "trunk" });
  answers.moved = await git.remoteDefault(root);
  side.connect(root, null);
  answers.offline = [
    await outcome(() => git.remoteDefault(root)),
    await outcome(() => git.fetchBranch(root, "main")),
    await outcome(() => git.refreshBranch(root, "main")),
  ];
  return answers;
});

both(
  "The changes that are in no commit",
  async (side) => {
    const { root, tree } = project(side);
    const { git } = side;
    const base = side.id(root);
    const answers: Answers = {};
    const read = async (name: string) => {
      answers[name] = {
        uncommitted: await git.uncommitted(tree),
        files: await git.uncommittedFiles(tree),
        status: await git.statusOf(tree),
        changed: await git.changedSince(tree, base),
        letters: await git.statusSince(tree, base),
        lines: await git.linesSince(tree, base),
        untracked: await git.untracked(tree),
        indexed: await git.indexed(tree),
      };
    };
    await read("clean");
    side.write(tree, {
      "one.txt": "one\ntwo changed\nthree\n",
      "deep/two.txt": null,
      "deep/new.txt": "new\n",
      "a folder/file one.txt": "1\n",
      "a folder/in/two.txt": "2\n",
      "noise.log": "log\n",
      "build/out.txt": "out\n",
    });
    await read("changed");
    side.add(tree, "a folder", "one.txt");
    await read("added");
    side.write(tree, {
      "one.txt": "one\ntwo\n",
      "a folder/file one.txt": null,
    });
    await read("changed again");
    side.add(tree);
    side.commit(tree);
    await read("committed");
    const between = [];
    for (const [from, to] of [
      [base, "topic"],
      ["topic", base],
      [base, base],
    ])
      between.push(
        await git.statusSince(root, from, to),
        await git.linesSince(root, from, to),
      );
    answers.between = between;
    side.reset(tree, base);
    side.write(tree, { "image.bin": "\0one", "no end.txt": "last" });
    symlinkSync("one.txt", join(tree, "link"));
    chmodSync(join(tree, "one.txt"), 0o755);
    side.add(tree);
    await read("other kinds");
    side.reset(tree, base);
    // Another repository in the folder.
    side.init(join(tree, "inner"));
    side.write(join(tree, "inner"), { "file.txt": "inner\n" });
    await read("inner");
    rmSync(join(tree, "inner"), { recursive: true });
    side.write(tree, { "closed/file.txt": "x\n" });
    chmodSync(join(tree, "closed"), 0);
    answers.closed = (await git.statusOf(tree)).partial;
    chmodSync(join(tree, "closed"), 0o700);
    return answers;
  },
  ({ changed }) => assert.equal(changed.files.length, 5),
);

both(
  "The rules that ignore a file",
  async (side) => {
    const { root, tree } = project(side);
    const { git } = side;
    const rules = await git.excludeFile(tree);
    const paths = [
      ...["specs/one.md", "specs/team.md", "deep/specs/one.md", "a.log"],
      ...["build/x", "deep/build/x", "deep/a.log", "one.txt", "secret.env"],
    ];
    const answers: Answers = {};
    const read = async (name: string) => {
      answers[name] = {
        ignored: await Promise.all(paths.map((p) => git.isIgnored(tree, p))),
        inSpecs: await git.ignoredIn(tree, "specs"),
        elsewhere: await git.ignoredOutside(tree, "specs"),
        status: await git.uncommitted(tree),
      };
    };
    side.write(tree, {
      "specs/one.md": "1\n",
      "specs/team.md": "2\n",
      "deep/a.log": "log\n",
      "deep/build/x": "x\n",
      "build/in/x": "x\n",
      "build/y": "y\n",
      "logs/a.log": "log\n",
      "mixed/a.log": "log\n",
      "mixed/b.txt": "b\n",
      "secret.env": "1\n",
    });
    await read("without");
    for (const lines of [
      ["/specs/"],
      ["!/specs/", "/specs/one.md"],
      ["# A note", "", "specs"],
      ["!specs", "*.md", "!team.md"],
      ["!specs/", "specs/**", "!specs/team.md"],
    ]) {
      const before = readFileSync(rules, "utf8");
      writeFileSync(rules, before + lines.join("\n") + "\n");
      await read(lines.join(" "));
    }
    // The file of the project wins over the one of this Mac.
    side.save(tree, { ".gitignore": "!*.md\n/specs/one.md\n" });
    await read("project");
    answers.main = await git.isIgnored(root, "specs/one.md");
    return answers;
  },
  (answers) => {
    assert.deepEqual(answers["/specs/"].inSpecs, [
      "specs/one.md",
      "specs/team.md",
    ]);
    assert.deepEqual(answers.without.elsewhere, [
      ...["build/", "deep/a.log", "logs/", "secret.env"],
    ]);
  },
);

both(
  "What a commit has, and a text that no branch has",
  async (side) => {
    const { root } = project(side);
    const { git } = side;
    const commit = side.save(root, {
      "Specs/a b.md": "1\n",
      "Specs/in/c": "2",
    });
    const long = side.save(root, { "long.md": "é".repeat(33_000) });
    const id = git.keepText(root, "A plan with é\n");
    return {
      top: await git.entries(root, commit),
      named: await git.entries(root, "origin/main"),
      names: await git.entryNames(root, commit + ":Specs"),
      files: await git.filesAt(root, commit, [
        ...["Specs/in/c", "Specs/a b.md", "Specs/a*", "Specs", "Specs/in/"],
        ...["gone", "one.txt", "one.txt/", "a\\b"],
      ]),
      // It was not there yet.
      before: await git.filesAt(root, "origin/main", ["Specs/in/c", "one.txt"]),
      without: await git.filesAt(root, "gone", []),
      noFiles: await outcome(() => git.filesAt(root, "gone", ["one.txt"])),
      noFolder: await outcome(() => git.entryNames(root, commit + ":gone")),
      noCommit: await outcome(() => git.entries(root, "gone")),
      id,
      text: side.textOf(root, id),
      whole: await git.textAt(root, commit, "Specs/a b.md"),
      noText: await git.textAt(root, commit, "gone.md"),
      ofFolder: await git.textAt(root, commit, "Specs"),
      tooLong: await outcome(() => git.textAt(root, long, "long.md")),
    };
  },
  (answers) => {
    assert.deepEqual(answers.files, ["Specs/a b.md", "Specs/in/c", "one.txt"]);
    assert.deepEqual(answers.before, ["one.txt"]);
    assert.deepEqual(
      [answers.whole, answers.noText, answers.ofFolder],
      ["1\n", undefined, undefined],
    );
    assert.match(JSON.stringify(answers.tooLong), /failed/);
  },
);

both("What a cleanup asks", async (side) => {
  const { root, tree } = project(side);
  const { git } = side;
  const answers: Answers = {};
  const at = 1_700_000_000;
  const own = side.save(tree, { "a.txt": "a\n" }, at);
  const moved = await git.movedAt(tree);
  answers.times = [
    await git.committedAt(root, own),
    // Git writes the date of the commit.
    moved,
  ];
  side.save(tree, { "a.txt": "b\n" }, at + 10);
  const { folder } = await git.placeOf(tree);
  let head = side.id(tree);
  const read = async (name: string) => {
    const seen = new Set(await git.history(root, folder));
    const stay = new Set(await git.branchHistory(root));
    answers[name] = {
      seen,
      stay,
      lost: await git.lostWith(root, folder, seen, [head]),
      lostToo: await git.lostWith(root, folder, seen, [head, own]),
      staged: await git.hasStaged(root, folder),
    };
  };
  await read("two commits");
  side.reset(tree, own);
  head = own;
  await read("reset");
  side.checkout(tree, { detach: "HEAD" });
  head = side.save(tree, { "c.txt": "c\n" }, at + 20);
  await read("detached");
  side.write(tree, { "d.txt": "d\n" });
  await read("not staged");
  side.add(tree);
  await read("staged");
  // Git keeps its own folder when the files are gone.
  rmSync(tree, { recursive: true });
  await read("gone");
  side.init(side.at("empty"));
  answers.empty = [
    await outcome(() => git.movedAt(side.at("empty"))),
    await outcome(() => git.placeOf(side.at("empty"))),
    await outcome(() => git.head(side.at("empty"))),
  ];
  return answers;
});

both("Git never removes a worktree that has work", async (side) => {
  const { root, tree } = project(side);
  const { git } = side;
  const tried: unknown[] = [];
  const attempt = async () => {
    tried.push(await outcome(() => git.removeWorktree(root, tree)));
    tried.push(await git.worktrees(root));
  };
  side.write(tree, { "new.txt": "new\n" });
  await attempt();
  side.write(tree, { "new.txt": null, "one.txt": "changed\n" });
  await attempt();
  side.reset(tree, "HEAD");
  side.lock(root, tree);
  await attempt();
  tried.push(await outcome(() => git.removeWorktree(root, root)));
  for (const name of ["ignored", "gone"]) {
    side.addWorktree(root, side.at(name), { create: name });
    if (name === "gone") rmSync(side.at(name), { recursive: true });
    else side.write(side.at(name), { "a.log": "log\n" });
    await git.removeWorktree(root, side.at(name));
    tried.push(await git.worktrees(root));
  }
  return { tried };
});

const watchStore = (store: Store): Store => ({
  ...watch(store, "store."),
  withIndex: (...args) => watch(store.withIndex(...args), "index."),
});

// The IDs of the merged files are not those of Git, so the names of the files stand
// for them.
both("Comparing two tasks that change other files", async (side) => {
  const restore = ignoreSettings();
  const { github, root, tree } = project(side);
  const { git } = side;
  const base = side.id(root, "origin/main");
  side.addWorktree(root, side.at("other"), { create: "other" });
  const a = side.save(tree, { "a.txt": "a\n", "one.txt": "one\n" });
  const b = side.save(side.at("other"), { "deep/two.txt": null, "b/c": "c" });
  const far = side.save(github, { "far.txt": "far\n" });
  const folder = side.at("store");
  mkdirSync(folder);
  const store = watchStore(git.openStore(root, folder, AbortSignal.any([])));
  await store.create();
  const answers: Answers = { objects: await store.objects() };
  writeFileSync(
    join(folder, "objects/info/alternates"),
    answers.objects as string,
  );
  answers.known = [
    await outcome(() => store.has(a)),
    await outcome(() => store.has(far)),
    await outcome(() => store.rootHas(far)),
  ];
  await git.fetchCommit(folder, root, far);
  answers.fetched = [
    await outcome(() => store.has(far)),
    await outcome(() => store.rootHas(far)),
    await outcome(() => git.fetchCommit(folder, root, "f".repeat(40))),
    await outcome(() => git.fetchCommit(join(root, ".git"), root, far)),
    await outcome(() => store.rootHas(far)),
  ];
  const join2 = async (x: string, y: string, ours: boolean) => {
    const { tree, paths } = await store.merge(base, x, y, ours);
    const commit = await store.commitTree(tree, x, y);
    // The same content gives the same commit.
    assert.equal(await store.commitTree(tree, x, y), commit);
    return { commit, paths };
  };
  const [one, two] = [await join2(base, a, true), await join2(base, b, true)];
  const all = await join2(one.commit, two.commit, false);
  answers.merged = {
    paths: [one.paths, two.paths, all.paths],
    one: await store.changed(base, one.commit),
    all: await store.changed(base, all.commit),
    has: await store.contains(all.commit, b),
    not: await store.contains(b, all.commit),
    noCommit: await outcome(() => store.contains(a, "f".repeat(40))),
  };
  const [mine, other] = [side.at("mine"), side.at("theirs")];
  side.addWorktree(root, mine, { detach: base });
  side.addWorktree(root, other, { detach: base });
  ({ paths: answers.conflict } = await store.merge(
    base,
    side.save(mine, { "both.txt": "mine\n", "x.txt": "x\n" }),
    side.save(other, { "both.txt": "theirs\n", "y.txt": "y\n" }),
  ));
  const settings = await store.programs(tree);
  answers.programs = [settings.drivers, settings.filters];
  const read = async (cwd: string) => {
    const { folder: place, head, headTree } = await store.locate(cwd);
    const index = side.at("index-copy");
    writeFileSync(index, readFileSync(join(place, "index")));
    const copy = watchStore(store).withIndex(cwd, index, settings);
    const changed = await copy.changed();
    const merging = await copy.isMerging();
    await copy.update(changed);
    const tree = await copy.writeTree();
    const commit =
      tree === headTree ? head : await store.commitTree(tree, head);
    return {
      ...{ place, head, changed: changed.sort(), merging },
      same: tree === headTree,
      files: await store.changed(head, commit),
    };
  };
  answers.clean = await read(tree);
  side.write(tree, { "a.txt": null, "one.txt": "1\n", "in/new": "n" });
  side.write(tree, { "noise.log": "log\n" });
  answers.changed = await read(tree);
  // The worktree itself stays as it was.
  answers.after = await git.uncommitted(tree);
  restore();
  return answers;
});

// One call of each question, with a commit that both sides have.
const calls: {
  [K in keyof Git]: (git: Git, cwd: string, head: string) => unknown;
} = {
  sharedFolder: (git, cwd) => git.sharedFolder(cwd),
  sharedFolderOf: (git, cwd) => git.sharedFolderOf(cwd),
  checkoutOf: (git, cwd) => git.checkoutOf(cwd),
  originUrl: (git, cwd) => git.originUrl(cwd),
  worktrees: (git, cwd) => git.worktrees(cwd),
  defaultBranch: (git, cwd) => git.defaultBranch(cwd),
  localDefault: (git, cwd) => git.localDefault(cwd),
  refs: (git, cwd) => git.refs(cwd, ["refs/heads/"]),
  originBranches: (git, cwd) => git.originBranches(cwd),
  originCommits: (git, cwd) => git.originCommits(cwd, ["main"]),
  branchesOf: (git, cwd) => git.branchesOf(cwd, "main"),
  head: (git, cwd) => git.head(cwd),
  commitAt: (git, cwd) => git.commitAt(cwd, "main"),
  contains: (git, cwd, head) => git.contains(cwd, "main", head),
  beyondRef: (git, cwd, head) => git.beyondRef(cwd, head, "refs/heads/main"),
  beyondOrigin: (git, cwd, head) => git.beyondOrigin(cwd, head),
  countBeyondOrigin: (git, cwd, head) => git.countBeyondOrigin(cwd, head),
  remoteDefault: (git, cwd) => git.remoteDefault(cwd),
  fetchBranch: (git, cwd) => git.fetchBranch(cwd, "main"),
  refreshBranch: (git, cwd) => git.refreshBranch(cwd, "main"),
  uncommitted: (git, cwd) => git.uncommitted(cwd),
  uncommittedFiles: (git, cwd) => git.uncommittedFiles(cwd),
  entries: (git, cwd) => git.entries(cwd, "HEAD"),
  entryNames: (git, cwd) => git.entryNames(cwd, "HEAD"),
  filesAt: (git, cwd) => git.filesAt(cwd, "HEAD", ["one.txt"]),
  textAt: (git, cwd, head) => git.textAt(cwd, head, "one.txt"),
  isIgnored: (git, cwd) => git.isIgnored(cwd, "one.txt"),
  excludeFile: (git, cwd) => git.excludeFile(cwd),
  ignoredIn: (git, cwd) => git.ignoredIn(cwd, "specs"),
  ignoredOutside: (git, cwd) => git.ignoredOutside(cwd, "specs"),
  keepText: (git, cwd) => git.keepText(cwd, "text"),
  topFolder: (git, cwd) => git.topFolder(cwd),
  mergeBase: (git, cwd) => git.mergeBase(cwd, "main"),
  replacedIn: (git, cwd, head) => git.replacedIn(cwd, head, head),
  blame: (git, cwd, head) => git.blame(cwd, head, "one.txt", ["1,1"]),
  mainline: (git, cwd) => git.mainline(cwd, "main"),
  after: (git, cwd, head) => git.after(cwd, head, "main"),
  commitsBetween: (git, cwd, head) => git.commitsBetween(cwd, head, "main"),
  sizeOf: (git, cwd, head) => git.sizeOf(cwd, head),
  changedSince: (git, cwd, head) => git.changedSince(cwd, head),
  statusSince: (git, cwd, head) => git.statusSince(cwd, head),
  linesSince: (git, cwd, head) => git.linesSince(cwd, head),
  untracked: (git, cwd) => git.untracked(cwd),
  patchSince: (git, cwd, head) => git.patchSince(cwd, head, "one.txt"),
  patchOfNew: (git, cwd) => git.patchOfNew(cwd, "one.txt"),
  statusOf: (git, cwd) => git.statusOf(cwd),
  placeOf: (git, cwd) => git.placeOf(cwd),
  movedAt: (git, cwd) => git.movedAt(cwd),
  committedAt: (git, cwd, head) => git.committedAt(cwd, head),
  indexed: (git, cwd) => git.indexed(cwd),
  history: (git, cwd) => git.history(cwd, join(cwd, ".git")),
  branchHistory: (git, cwd) => git.branchHistory(cwd),
  lostWith: (git, cwd, head) =>
    git.lostWith(cwd, join(cwd, ".git"), [head], []),
  hasStaged: (git, cwd) => git.hasStaged(cwd, join(cwd, ".git")),
  countBeyond: (git, cwd, head) => git.countBeyond(cwd, head, "main"),
  tipOf: (git, cwd) => git.tipOf(cwd, "main"),
  originBranchesWith: (git, cwd, head) => git.originBranchesWith(cwd, head),
  upstreams: (git, cwd) => git.upstreams(cwd),
  moduleHistory: (git, cwd) => git.moduleHistory(cwd),
  moduleCommits: (git, cwd, head) => git.moduleCommits(cwd, [head]),
  removeWorktree: (git, cwd) => git.removeWorktree(cwd, cwd + "-tree"),
  fetchCommit: (git, cwd, head) => git.fetchCommit(cwd, cwd, head),
  openStore: (git, cwd) =>
    git.openStore(cwd, cwd, new AbortController().signal).create(),
};

type Index = ReturnType<Store["withIndex"]>;
const noPrograms: Programs = {
  ...{ filters: new Set(), drivers: new Set(), driver: undefined, env: {} },
};
const storeCalls: {
  [K in Exclude<keyof Store, "withIndex">]: (
    store: Store,
    cwd: string,
    head: string,
  ) => unknown;
} = {
  create: (store) => store.create(),
  objects: (store) => store.objects(),
  // Only the real Git has settings to give.
  programs: async (store, cwd) => {
    const { filters, drivers, driver } = await store.programs(cwd);
    return plain({ filters, drivers, driver });
  },
  has: (store, _, head) => store.has(head),
  rootHas: (store, _, head) => store.rootHas(head),
  contains: (store, _, head) => store.contains(head, head),
  commitTree: (store, _, head) => store.commitTree(head, head),
  merge: (store, _, head) => store.merge(head, head, head),
  changed: (store, _, head) => store.changed(head, head),
  mergeAttributes: (store, _, head) =>
    store.mergeAttributes(["one.txt"], head, noPrograms),
  locate: (store, cwd) => store.locate(cwd),
};
const indexCalls: { [K in keyof Index]: (index: Index) => unknown } = {
  changed: (index) => index.changed(),
  isMerging: (index) => index.isMerging(),
  filterAttributes: (index) => index.filterAttributes(["one.txt"]),
  recorded: (index) => index.recorded(),
  update: (index) => index.update(["one.txt"]),
  writeTree: (index) => index.writeTree(),
};

// Only the real Git answers these. The one in memory fails the test.
const realOnly = [
  ...["patchSince", "patchOfNew", "moduleHistory", "moduleCommits"],
  ...["replacedIn", "blame"],
  ...["store.mergeAttributes", "index.filterAttributes", "index.recorded"],
];

const names = Object.keys(calls) as (keyof Git)[];

for (const how of ["slow", "not installed", 1, 2, 3, 128] as Failure[])
  test(`Each question fails in the same way: ${how}`, async (t) => {
    const memory = createRepositories();
    const cwd = folder("fails");
    memory.init(cwd, url);
    const head = memory.commit(cwd);
    memory.fail(how);
    // A Git that does only this.
    const bin = folder("bin");
    if (how !== "not installed")
      writeFileSync(
        join(bin, "git"),
        "#!/bin/sh\n" + (how === "slow" ? "exec /bin/sleep 9" : "exit " + how),
        { mode: 0o755 },
      );
    const { PATH } = process.env;
    t.after(() => (process.env.PATH = PATH));
    process.env.PATH = bin;
    // Its limits are from 15 seconds to 10 minutes.
    const real = createGit(how === "slow" ? 0.002 : 1);
    const { signal } = new AbortController();
    const stores = [memory.git, real].map((git) =>
      git.openStore(cwd, cwd, signal),
    );
    const compare = async (name: string, asks: (() => unknown)[]) => {
      const [ours, theirs] = await Promise.all(asks.map(outcome));
      assert.deepEqual(ours, theirs, name);
    };
    await Promise.all([
      ...Object.entries(storeCalls).map(([name, call]) =>
        compare(
          "store." + name,
          stores.map((store) => () => call(store, cwd, head)),
        ),
      ),
      ...Object.entries(indexCalls).map(([name, call]) =>
        compare(
          "index." + name,
          stores.map(
            (store) => () =>
              call(store.withIndex(cwd, join(cwd, "index"), noPrograms)),
          ),
        ),
      ),
      ...names.map(async (name) => {
        const [ours, theirs] = await Promise.all(
          [memory.git, real].map((git) =>
            outcome(() => calls[name](git, cwd, head)),
          ),
        );
        // The one that waits for Git has another kind of error.
        if (name === "keepText")
          assert.deepEqual(
            ["failed" in ours, "failed" in theirs],
            [true, true],
          );
        else assert.deepEqual(ours, theirs, name);
      }),
    ]);
  });

both("A repository that Git cannot read", async (side) => {
  const { root } = project(side);
  const head = side.id(root);
  const answers: Answers = {};
  renameSync(join(root, ".git"), join(root, ".away"));
  for (const name of names)
    if (name !== "keepText" && !realOnly.includes(name))
      answers[name] = await outcome(() => calls[name](side.git, root, head));
  renameSync(join(root, ".away"), join(root, ".git"));
  answers.back = await side.git.head(root);
  return answers;
});

test("A question that the repository in memory does not know fails the test, even when the code hides the error", () => {
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const at = folder("unknown");
  const code = `
    import { test } from "node:test";
    import { createRepositories } from ${JSON.stringify(import.meta.resolve("./repositories.fixture.ts"))};
    test("hides it", async () => {
      const memory = createRepositories();
      memory.init(${JSON.stringify(at)});
      const head = memory.commit(${JSON.stringify(at)});
      await memory.git.patchSince(${JSON.stringify(at)}, head, "one").catch(() => "");
      await new Promise((done) => setTimeout(done, 5));
    });`;
  const file = join(folder("hides"), "hides.test.mjs");
  writeFileSync(file, code);
  const { status, stdout } = spawnSync(process.execPath, ["--test", file], {
    encoding: "utf8",
    env,
  });
  assert.equal(status, 1);
  assert.match(stdout, /does not know how Git writes a patch/);
  assert.match(stdout, /Git in the tests/);
});

test("The repository in memory answers every other question of the real Git", () => {
  const { signal } = new AbortController();
  const store = realGit.openStore("", "", signal);
  const all = [
    ...Object.keys(realGit),
    ...Object.keys(store).map((name) => "store." + name),
    ...Object.keys(store.withIndex("", "", {} as never)).map(
      (name) => "index." + name,
    ),
  ];
  assert.deepEqual(
    all.filter((name) => !compared.has(name) && !realOnly.includes(name)),
    [],
  );
});

both(
  "The commits between two others, the latest first",
  async (side) => {
    const { git } = side;
    const root = side.at("between");
    side.init(root);
    const first = side.save(root, { "a.txt": "1" });
    const [second, third] = ["Fix: the list | now", "Fix the name"].map(
      (title, i) => {
        side.write(root, { "a.txt": String(i + 2) });
        side.add(root);
        return side.commit(root, title);
      },
    );
    return {
      all: await git.commitsBetween(root, first, third),
      one: await git.commitsBetween(root, second, third),
      none: await git.commitsBetween(root, third, first),
      unknown: await outcome(() =>
        git.commitsBetween(root, "f".repeat(40), third),
      ),
    };
  },
  ({ all, none, one }) => {
    assert.deepEqual(
      all.map((c: { title: string }) => c.title),
      ["Fix the name", "Fix: the list | now"],
    );
    assert.deepEqual([one.length, none], [1, []]);
  },
);

both("The commits of a branch, and the size of each one", async (side) => {
  const { git } = side;
  const root = side.at("sizes");
  side.init(root);
  const first = side.save(root, { "a b.txt": "1\n2\n3\n", gone: "x\n" });
  side.write(root, { "a b.txt": "1\ntwo\n3\n4\n", gone: null });
  side.add(root);
  const second = side.commit(root, "Change it (#2)\n\nWhy.");
  side.write(root, { image: "\0" });
  side.add(root);
  const third = side.commit(root, "An image");
  const size = (commit: string) => git.sizeOf(root, commit);
  return {
    mainline: await git.mainline(root, "main"),
    after: await git.after(root, first, third),
    none: await git.after(root, third, first),
    base: await git.mergeBase(root, third, second),
    sizes: [await size(first), await size(second), await size(third)],
    short: await size(second.slice(0, 9)),
    unknown: await outcome(() => size("0".repeat(9))),
  };
});

test("The lines that a change takes away lead to who brought them, whatever the merge was", async () => {
  const root = join(folder("writers"), "app");
  const commit = (files: Record<string, string>, message: string) => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(root, name), text);
    realAuthor.add(root);
    return realAuthor.commit(root, message);
  };
  realAuthor.init(root);
  commit({ "a b.txt": "1\n2\n3\n4\n5\n6\n", "é.txt": "a\nb\n" }, "Start");
  commit({ "a b.txt": "1\ntwo\n3\n4\n5\n6\n" }, "Name the second (#3)");
  run(root, "switch", "-q", "-c", "topic");
  commit({ "a b.txt": "1\ntwo\n3\nfour\nfive\n6\n" }, "Work");
  run(root, "switch", "-q", "main");
  commit({ "é.txt": "a\nbee\n" }, "By hand");
  const merge = "Merge pull request #5 from example/topic";
  run(root, "merge", "-q", "--no-ff", "-m", merge, "topic");
  run(root, "switch", "-q", "-c", "fix");
  const head = commit(
    { "a b.txt": "1\n2\n3\n4\n6\n+++\n", "é.txt": "a\nb\n", new: "x\n" },
    "Repair",
  );
  // The default branch goes on meanwhile.
  run(root, "switch", "-q", "main");
  const base = commit({ "a b.txt": "other\n" }, "Later (#8)");
  // Nobody knows the pull request of what was committed by hand.
  assert.deepEqual(
    [...(await writersOf(realGit, root, base, head))],
    [
      [5, 2],
      [3, 1],
    ],
  );
  assert.equal((await writersOf(realGit, root, base, base)).size, 0);
  // One that is merged is in the default branch, whatever became of its own.
  const landing = await landingOf(realGit, root, "main", 8);
  assert.equal(landing?.head, base);
  assert.deepEqual(
    [...(await writersOf(realGit, root, landing!.base, base))],
    [
      [5, 2],
      [3, 1],
    ],
  );
  assert.equal(await landingOf(realGit, root, "main", 99), undefined);
  // A merge counts what it brings into the branch.
  assert.equal((await realGit.sizeOf(root, landing!.base)).lines, 4);
});
