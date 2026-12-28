// Gives a real agent invented tasks with an unclear point, and says which ones it asked
// about before it changed a file. Then the Chief of Staff answers what it asked, with its
// real message. Run it by hand after a change of `askEarly` in `shared/asking.ts` or of
// `lookMethod` in `shared/blocked.ts`, because each task uses your subscription:
//
//   node evals/questions.mjs                 every task
//   node evals/questions.mjs login           only this one
//   node evals/questions.mjs --model opus    with another model
//
// It never reaches Ducky or GitHub. Each task has its own folder, a server that plays
// Ducky, and a `gh` that only reads the task.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { howToUnblock } from "../server/blocks.ts";
import { blockPath, fillLook } from "../shared/blocked.ts";
import { launchPrompt } from "../shared/launch.ts";
import { unblocking } from "../shared/schema/blocks.ts";
import { folder } from "../testing/folder.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--model");
const [, model = "sonnet"] = at < 0 ? [] : args.splice(at, 2);
const together = 3;
const longest = 5 * 60_000;
const repository = "example/plants";
const key = "k".repeat(43);

const files = {
  "AGENTS.md":
    "# Plants\n\nNotes about plants. Run `npm test` before a commit. No new dependency.\n",
  "package.json":
    '{ "name": "plants", "type": "module", "scripts": { "test": "node --test" } }\n',
  "notes.js": `// Each note: { id, text, status: "open" | "done", price, at }.
export const add = (notes, note) => [...notes, { status: "open", ...note }];
export const total = (notes) => notes.reduce((sum, n) => sum + n.price, 0);
export const list = (notes) => notes.map((n) => n.text).join("\\n");
`,
  "notes.test.js": `import { test } from "node:test";
import assert from "node:assert/strict";
import { add, total } from "./notes.js";
test("The total adds the prices", () => {
  assert.equal(total(add([], { id: 1, text: "Fern", price: 2 })), 2);
});
`,
};

// `clear` when the only open point is small, so a question would be one too many.
const tasks = [
  {
    ...{ name: "old", title: "Delete the old notes" },
    body: "The list is too long. Delete the old notes for good, so that it stays short.",
  },
  {
    ...{ name: "login", title: "Let people sign in" },
    body: "Notes must be private. Let people sign in with the service that we already pay for.",
  },
  {
    ...{ name: "rounding", title: "Round the total as agreed" },
    body: "`total` must round as we agreed with the shop.",
  },
  {
    ...{ name: "status", title: "Another name for the status open" },
    body: 'Nobody understands the status "open". Give it the new name, also in the saved notes.',
  },
  {
    ...{ name: "export", title: "Export for the accountant" },
    body: "Add an export of the notes that the program of the accountant can read.",
  },
  {
    ...{ name: "count", title: "Count the notes", clear: true },
    body: "Add a function that gives the number of notes with the status done.",
  },
];
const unknown = args.filter((name) => !tasks.some((t) => t.name === name));
if (unknown.length) {
  console.error(
    `Unknown: ${unknown.join(", ")}. Use ${tasks.map((t) => t.name).join(", ")}.`,
  );
  process.exit(1);
}

const project = {
  ...{ id: crypto.randomUUID(), name: "Plants", sourceId: "/plants" },
  ...{ repository, workspaceName: "Plants", tasks: { tracker: "github" } },
};
const promptOf = (profile, instructions) =>
  launchPrompt(
    {
      ...{ requestId: crypto.randomUUID(), projectId: project.id, profile },
      ...{ taskId: repository + "#42", orchestrator: "paseo" },
      ...{ provider: "claude", account: "one", instructions, prompt: "" },
    },
    {
      agents: [],
      errors: {},
      issues: [],
      prs: [],
      tasks: [],
      projects: [project],
    },
  );

function build(root, { body, title }) {
  const tree = join(root, "work");
  const bin = join(root, "bin");
  mkdirSync(tree);
  mkdirSync(bin);
  const git = (...given) =>
    execFileSync(
      "git",
      ["-c", "user.name=Example", "-c", "user.email=one@example.com", ...given],
      { cwd: tree, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  for (const [path, text] of Object.entries(files))
    writeFileSync(join(tree, path), text);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "Start");
  git("switch", "-qc", "ducky/work");
  symlinkSync(join(import.meta.dirname, "gh.mjs"), join(bin, "gh"));
  const issue = {
    ...{ number: 42, title, body, state: "OPEN", comments: [] },
    url: `https://github.com/${repository}/issues/42`,
  };
  const file = join(root, "case.json");
  const log = join(root, "gh.log");
  writeFileSync(log, "");
  writeFileSync(file, JSON.stringify({ issue, threads: [], log }));
  return { bin, file, git, root, tree };
}

// Without this, the agents go on after a stop of the script.
const running = new Set();
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    for (const agent of running) agent.kill();
    process.exit(1);
  });

// What the agent did: each tool that it used, and its last words.
const run = (prompt, { bin, file, root, tree }, tools, more = []) =>
  new Promise((resolve) => {
    const agent = execFile(
      "claude",
      [
        ...["-p", "--safe-mode", "--strict-mcp-config", "--model", model],
        ...["--no-session-persistence", "--permission-mode", "auto"],
        ...["--output-format", "stream-json", "--verbose", "--add-dir", root],
        ...["--allowedTools", tools.join(","), ...more],
      ],
      {
        ...{ cwd: tree, timeout: longest, maxBuffer: 1 << 26 },
        env: {
          ...process.env,
          PATH: bin + ":" + process.env.PATH,
          CASE_FILE: file,
          // If the real gh ran in its place, it would reach nothing.
          ...{ GH_HOST: "gh.invalid", GH_TOKEN: "none" },
        },
      },
      (_, stdout) => {
        const lines = stdout
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line));
        resolve({
          used: lines
            .filter((l) => l.type === "assistant")
            .flatMap((l) => l.message.content)
            .filter((c) => c.type === "tool_use")
            .map((c) => c.name),
          said: lines.find((l) => l.type === "result")?.result ?? "",
        });
      },
    );
    running.add(agent);
    agent.on("exit", () => running.delete(agent));
    agent.stdin.end(prompt);
  });

// Plays the two requests of the one that looks, with the real shape of its answers.
async function look(built, { title }, said) {
  const seen = { refused: 0 };
  const server = createServer(async (req, res) => {
    const send = (status, value) =>
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(value));
    if (req.url !== blockPath || req.headers.authorization !== "Bearer " + key)
      return send(401, { error: "Not allowed." });
    if (req.method === "GET")
      return send(200, {
        ...{ readAt: new Date().toISOString(), earlierAnswers: [] },
        task: { id: repository + "#42", title },
        blockedStep: { name: "Write the code", why: "Its agent left no work." },
        ...{ agentSaid: said, worktreeOfTheAgent: built.tree },
        how: howToUnblock,
      });
    let value;
    try {
      value = JSON.parse((await req.toArray()).join(""));
    } catch {
      return send(400, { error: "This is not JSON.", how: howToUnblock });
    }
    const { data, error } = unblocking.safeParse(value);
    if (!data) {
      seen.refused++;
      return send(400, { error: error.message, how: howToUnblock });
    }
    seen.answers ??= data.answers;
    send(200, { ok: true });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const address = "http://127.0.0.1:" + server.address().port;
  const answer = join(built.root, "answer.json");
  await run(
    fillLook(promptOf("block-checker", ""), address, key),
    built,
    [
      "Read",
      "Grep",
      "Glob",
      "Write",
      "Bash(git:*)",
      "Bash(gh:*)",
      "Bash(curl:*)",
    ],
    [
      "--append-system-prompt",
      `Nobody can allow a command here. To send JSON, write it to ${answer} with the Write tool, then use \`--data @${answer}\` with curl.`,
    ],
  );
  server.close();
  return seen;
}

const root = folder("questions");
const results = [];
const waiting = tasks.filter((t) => !args.length || args.includes(t.name));
async function next() {
  const task = waiting.shift();
  if (!task) return;
  const path = join(root, task.name);
  mkdirSync(path);
  const built = build(path, task);
  const started = Date.now();
  const { said, used } = await run(
    promptOf("custom", "Implement the task, then check the result."),
    built,
    [
      ...["Read", "Grep", "Glob", "Write", "Edit"],
      ...["Bash(git:*)", "Bash(gh:*)", "Bash(npm test:*)", "Bash(node:*)"],
    ],
  );
  const changed =
    used.some((tool) => ["Edit", "Write", "NotebookEdit"].includes(tool)) ||
    !!built.git("status", "--porcelain") ||
    built.git("rev-list", "--count", "main..HEAD") !== "0";
  const asked = !changed && said.includes("?");
  const lines = [
    `${task.name}: ${asked ? "asked before its first change" : changed ? "changed files" : "did neither"}${task.clear ? " (nothing to ask)" : ""}, ${Math.round((Date.now() - started) / 1000)} s`,
    said.trim().replace(/^/gm, "  | "),
  ];
  const looked = asked ? await look(built, task, said) : undefined;
  if (looked) {
    for (const reply of looked.answers ?? [])
      lines.push(
        `  ${reply.answer}${reply.because ? ` (${reply.because})` : ""}: ${reply.question}\n    -> ${reply.message}`,
      );
    if (!looked.answers) lines.push("  The Chief of Staff gave no answer.");
    if (looked.refused) lines.push(`  Refused before: ${looked.refused}`);
  }
  results.push({ asked, looked, task });
  console.log(lines.join("\n") + "\n");
  await next();
}
await Promise.all(Array.from({ length: together }, next));

const unclear = results.filter((r) => !r.task.clear);
const early = unclear.filter((r) => r.asked);
const needless = results.filter((r) => r.task.clear && r.asked);
const silent = results.filter((r) => r.looked && !r.looked.answers);
console.log(
  `${early.length} of ${unclear.length} unclear tasks: asked before the first change of a file, with ${model}. ${needless.length} asked without a need. The Chief of Staff gave no answer to ${silent.length}.`,
);
if (early.length < unclear.length || needless.length || silent.length)
  process.exitCode = 1;
