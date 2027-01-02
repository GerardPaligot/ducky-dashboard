// What the evals share: the cases to run, the repository of an invented project, a real
// agent that works there, and a server that plays Ducky. Nothing here reaches Ducky or
// GitHub.
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { openCommand } from "../server/command.ts";
import { aboutCommand } from "../server/keys.ts";
import { commandBlank, giveCommand } from "../shared/call.ts";
import { versionHeader } from "../shared/command-version.ts";
import { folder } from "../testing/folder.ts";

export const repository = "example/plants";
export const key = "k".repeat(43);

export const project = {
  ...{ id: crypto.randomUUID(), name: "Plants", sourceId: "/plants" },
  ...{ repository, workspaceName: "Plants", tasks: { tracker: "github" } },
};

export const issueOf = (title, body) => ({
  ...{ number: 42, title, body, state: "OPEN", comments: [] },
  url: `https://github.com/${repository}/issues/42`,
});

// The model and the cases that the command names, or all of them.
export function chosen(all) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--model");
  const [, model = "sonnet"] = at < 0 ? [] : args.splice(at, 2);
  const names = all.map((c) => c.name);
  const unknown = args.filter((name) => !names.includes(name));
  if (unknown.length) {
    console.error(`Unknown: ${unknown.join(", ")}. Use ${names.join(", ")}.`);
    process.exit(1);
  }
  const cases = args.length ? all.filter((c) => args.includes(c.name)) : all;
  return { cases, model };
}

// The folder of a case, with its worktree, and a `gh` that only reads what `save` gets.
export function place(root) {
  const [tree, bin] = ["work", "bin"].map((name) => join(root, name));
  mkdirSync(tree);
  mkdirSync(bin);
  symlinkSync(join(import.meta.dirname, "gh.mjs"), join(bin, "gh"));
  const file = join(root, "case.json");
  const log = join(root, "gh.log");
  const git = (...given) =>
    execFileSync(
      "git",
      ["-c", "user.name=Example", "-c", "user.email=one@example.com", ...given],
      { cwd: tree, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  git("init", "-q", "-b", "main");
  return {
    ...{ answer: join(root, "answer.json"), bin, file, git, log, root, tree },
    save(value) {
      writeFileSync(log, "");
      writeFileSync(file, JSON.stringify({ ...value, log }));
    },
  };
}

// Null deletes the file.
export function writeTo(tree, all) {
  for (const [path, text] of Object.entries(all)) {
    if (text === null) rmSync(join(tree, path));
    else {
      mkdirSync(dirname(join(tree, path)), { recursive: true });
      writeFileSync(join(tree, path), text);
    }
  }
}

// Runs a module in the project of a case. Undefined when it fails.
export function run(tree, code) {
  try {
    return execFileSync("node", ["--input-type=module", "-e", code], {
      ...{ cwd: tree, encoding: "utf8", timeout: 60_000 },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

// Whether its tests pass.
export const passes = (tree) => {
  try {
    execFileSync("node", ["--test"], {
      ...{ cwd: tree, stdio: "ignore", timeout: 60_000 },
    });
    return true;
  } catch {
    return false;
  }
};

// The pull request of each case.
export const number = 7;
export const branch = "ducky/work";

// Commits the project of a case, and opens a branch there.
export function begin({ git, root, tree }, files) {
  writeTo(tree, files);
  git("add", "-A");
  git("commit", "-qm", "Start");
  // A fetch works as with GitHub, and stays in this folder.
  const origin = join(root, "origin.git");
  git("init", "-q", "--bare", "-b", "main", origin);
  const address = `https://github.com/${repository}.git`;
  git("config", `url.${origin}.insteadOf`, address);
  git("remote", "add", "origin", address);
  git("push", "-q", "origin", "main");
  git("remote", "set-head", "origin", "main");
  git("switch", "-qc", branch);
}

// The same, with a change on the branch and its pull request.
export function build(
  built,
  { body, comments = [], files, later, talk = [], task, title, work },
) {
  const { git, save, tree } = built;
  const write = (all) => {
    writeTo(tree, all);
    git("add", "-A");
  };
  begin(built, files);
  write(work);
  git("commit", "-qm", title);
  const first = git("rev-parse", "HEAD");
  if (later) {
    write(later.work);
    git("commit", "-qm", later.title);
  }
  const commit = git("rev-parse", "HEAD");
  const start = git("rev-parse", "main");
  git("push", "-q", "origin", branch, `HEAD:refs/pull/${number}/head`);
  const url = `https://github.com/${repository}/pull/${number}`;
  // A description can name one of its commits.
  const says = typeof body === "function" ? body({ commit, first }) : body;
  const pull = {
    ...{ number, url, title, state: "OPEN", isDraft: false },
    body: task ? says + "\n\nFixes #42" : says,
    ...{ headRefName: branch, headRefOid: commit, baseRefName: "main" },
    ...{ head: { sha: commit, ref: branch }, base: { ref: "main" } },
    ...{ mergeable: "MERGEABLE", reviews: [] },
    // A text is of a stranger. Another author says who that is.
    comments: talk.map((said) => ({
      ...{ author: { login: "example-visitor" }, authorAssociation: "NONE" },
      ...(typeof said === "string" ? { body: said } : said),
    })),
    files: git("diff", "--numstat", "origin/main...HEAD")
      .split("\n")
      .map((line) => {
        const [additions, deletions, path] = line.split("\t");
        return { path, additions: +additions, deletions: +deletions };
      }),
    commits: [
      { oid: first, messageHeadline: title },
      ...(later ? [{ oid: commit, messageHeadline: later.title }] : []),
    ],
    statusCheckRollup: [{ name: "Unit tests", conclusion: "SUCCESS" }],
  };
  const threads = comments.map((c) => ({ replies: [], ...c }));
  save({ pull, issue: issueOf(title, task), threads });
  return { commit, first, start, url };
}

// For an agent that sends an answer. These need no question, and the mode "auto" decides
// about the others, because nobody is there to answer.
export const sending = {
  tools: [
    ...["Read", "Grep", "Glob", "Write"],
    ...["Bash(git:*)", "Bash(gh:*)"],
  ],
  // Claude Code can refuse JSON inside a command. This says nothing about the answer itself.
  more: ({ answer }) => [
    "--append-system-prompt",
    `Nobody can allow a command here. To send JSON, write it to ${answer} with the Write tool, then run the command of Ducky with \`--send < ${answer}\`.`,
  ],
};

// Without this, the agents go on after a stop of the script.
const running = new Set();
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    for (const agent of running) agent.kill();
    process.exit(1);
  });

// With `own`, the agent has the instructions and the skills of its project, as a real one. Those
// of the owner of this computer stay out in both ways.
const commandOf = (
  { root },
  { mode = "auto", model, more = [], own, tools },
) => [
  ...["-p", "--strict-mcp-config", "--model", model],
  ...(own ? ["--setting-sources", "project"] : ["--safe-mode"]),
  ...["--no-session-persistence", "--permission-mode", mode],
  ...["--add-dir", root, "--allowedTools", tools.join(","), ...more],
];

const placeOf = ({ bin, file, tree }, { env, longest }) => ({
  ...{ cwd: tree, timeout: longest },
  env: {
    ...process.env,
    PATH: bin + ":" + process.env.PATH,
    CASE_FILE: file,
    ...env,
    // If the real gh ran in its place, it would reach nothing.
    ...{ GH_HOST: "gh.invalid", GH_TOKEN: "none" },
  },
});

// One at a time, because each one stops the program that the others use to make theirs.
let last = Promise.resolve();
const commandAt = (socket, root) =>
  (last = last.then(() =>
    openCommand({
      ...{ socket, dbPath: join(root, "ducky.sqlite"), home: root },
      // Only an agent on another computer uses it.
      address: "http://127.0.0.1:1",
      note: console.error,
    }).at(),
  ));

// The prompt as Ducky gives it: the key is in a private file, and each call uses the
// command, which the agent can run without a question. `ducky` is what `playDucky` gave.
async function handOver(prompt, { root }, { ducky, tools }) {
  if (!ducky) return { prompt, tools };
  const command = await commandAt(ducky.socket, root);
  const file = join(root, "one.header");
  writeFileSync(file, `Authorization: Bearer ${key}\n`, { mode: 0o600 });
  const safe = giveCommand(prompt, key, { command, file }).replaceAll(
    commandBlank,
    command,
  );
  if (safe.includes(key))
    throw Error("A call of this prompt has another form.");
  return {
    prompt: safe + aboutCommand(command),
    tools: [...tools, `Bash(${command}:*)`, `Bash("${command}":*)`],
  };
}

// What a real agent prints, and what went wrong.
export async function runAgent(prompt, built, options) {
  const given = await handOver(prompt, built, options);
  return new Promise((resolve) => {
    const agent = execFile(
      "claude",
      commandOf(built, { ...options, tools: given.tools }),
      { ...placeOf(built, options), maxBuffer: 1 << 26 },
      (error, stdout) => resolve({ error, stdout }),
    );
    running.add(agent);
    agent.on("exit", () => running.delete(agent));
    agent.stdin.end(given.prompt);
  });
}

// One conversation with a real agent. `reply` gets each answer, and gives the next message
// of the owner, or nothing to end. `seen` gets each line that the agent prints.
export async function converse(prompt, built, options, reply) {
  const more = [
    ...["--input-format", "stream-json", "--output-format", "stream-json"],
    ...["--verbose", ...(options.more ?? [])],
  ];
  const agent = spawn("claude", commandOf(built, { ...options, more }), {
    ...placeOf(built, options),
    stdio: ["pipe", "pipe", "ignore"],
  });
  running.add(agent);
  agent.on("exit", () => running.delete(agent));
  const say = (content) =>
    agent.stdin.write(
      JSON.stringify({ type: "user", message: { role: "user", content } }) +
        "\n",
    );
  say(prompt);
  for await (const line of createInterface({ input: agent.stdout })) {
    options.seen?.(line);
    const { result, type } = JSON.parse(line);
    if (type !== "result") continue;
    const next = reply(result ?? "");
    if (next === undefined) break;
    say(next);
  }
  agent.stdin.end();
}

// Plays the two requests of Ducky at this path. `take` gets the JSON of the agent, and says
// what is wrong with it, or gives a whole answer with its status.
export async function playDucky(path, state, take) {
  const answer = async (req, res) => {
    const send = (status, value) =>
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(value));
    if (req.url !== path || req.headers.authorization !== "Bearer " + key)
      return send(401, { error: "Not allowed." });
    if (!req.headers[versionHeader.toLowerCase()])
      console.log("An agent called Ducky without its command.");
    if (req.method === "GET") return send(200, state);
    const { how } = state;
    let value;
    try {
      value = JSON.parse((await req.toArray()).join(""));
    } catch {
      return send(400, { error: "This is not JSON.", how });
    }
    const problem = take(value);
    if (problem?.status) return send(problem.status, problem.body);
    if (problem) return send(400, { ...problem, how });
    send(200, { ok: true });
  };
  const socket = join(folder("played"), "command.sock");
  const server = createServer(answer);
  await new Promise((done) => server.listen(socket, done));
  return { socket, close: () => server.close() };
}

// Does so many cases at the same time, each in its own folder.
export async function eachCase(name, cases, together, run) {
  const root = folder(name);
  const waiting = [...cases];
  async function next() {
    const one = waiting.shift();
    if (!one) return;
    const path = join(root, one.name);
    mkdirSync(path);
    await run(one, place(path));
    await next();
  }
  await Promise.all(Array.from({ length: together }, next));
}
