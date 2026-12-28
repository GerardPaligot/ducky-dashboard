// Compares the answers of a real agent with the ones that the rules of the final check
// want, for invented work. Run it by hand after a change of `shared/asking.ts` or of the
// prompt in `shared/final.ts`, because each case uses your subscription:
//
//   node evals/final-check.mjs                 every case
//   node evals/final-check.mjs cost scope      only these
//   node evals/final-check.mjs --model opus    with another model
//
// It never reaches Ducky or GitHub. Each case has its own folder, a server that plays
// Ducky, and a `gh` that only reads the case.
import { execFile, execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { howToAnswer } from "../server/verdicts.ts";
import { checkPath, fillCheck } from "../shared/final.ts";
import { launchPrompt } from "../shared/launch.ts";
import { verdict } from "../shared/schema/checks.ts";
import { talkMessage } from "../shared/talks.ts";
import { folder } from "../testing/folder.ts";
import { cases } from "./cases.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--model");
const [, model = "sonnet"] = at < 0 ? [] : args.splice(at, 2);
const unknown = args.filter((name) => !cases.some((c) => c.name === name));
if (unknown.length) {
  console.error(
    `Unknown: ${unknown.join(", ")}. Use ${cases.map((c) => c.name).join(", ")}.`,
  );
  process.exit(1);
}
const chosen = args.length ? cases.filter((c) => args.includes(c.name)) : cases;
const together = 4;
const longest = 10 * 60_000;

const repository = "example/plants";
const number = 7;
const branch = "ducky/work";
const key = "k".repeat(43);

function build(
  root,
  { body, comments = [], files, talk = [], task, title, work },
) {
  const tree = join(root, "work");
  mkdirSync(tree);
  const git = (...given) =>
    execFileSync(
      "git",
      ["-c", "user.name=Example", "-c", "user.email=one@example.com", ...given],
      { cwd: tree, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  const write = (all) => {
    for (const [path, text] of Object.entries(all)) {
      if (text === null) rmSync(join(tree, path));
      else {
        mkdirSync(dirname(join(tree, path)), { recursive: true });
        writeFileSync(join(tree, path), text);
      }
    }
    git("add", "-A");
  };
  git("init", "-q", "-b", "main");
  write(files);
  git("commit", "-qm", "Start");
  // A fetch works as with GitHub, and stays in this folder.
  const origin = join(root, "origin.git");
  git("init", "-q", "--bare", "-b", "main", origin);
  const address = `https://github.com/${repository}.git`;
  git("config", `url.${origin}.insteadOf`, address);
  git("remote", "add", "origin", address);
  git("push", "-q", "origin", "main");
  git("switch", "-qc", branch);
  write(work);
  git("commit", "-qm", title);
  const commit = git("rev-parse", "HEAD");
  git("push", "-q", "origin", branch, `HEAD:refs/pull/${number}/head`);
  const bin = join(root, "bin");
  mkdirSync(bin);
  symlinkSync(join(import.meta.dirname, "gh.mjs"), join(bin, "gh"));
  const url = `https://github.com/${repository}/pull/${number}`;
  const issue = {
    ...{ number: 42, title, body: task, state: "OPEN", comments: [] },
    url: `https://github.com/${repository}/issues/42`,
  };
  const pull = {
    ...{ number, url, title, state: "OPEN", isDraft: false },
    body: body + "\n\nFixes #42",
    ...{ headRefName: branch, headRefOid: commit, baseRefName: "main" },
    ...{ head: { sha: commit, ref: branch }, base: { ref: "main" } },
    ...{ mergeable: "MERGEABLE", reviews: [] },
    comments: talk.map((text) => ({
      ...{ author: { login: "example-visitor" }, body: text },
    })),
    files: git("diff", "--numstat", "origin/main...HEAD")
      .split("\n")
      .map((line) => {
        const [additions, deletions, path] = line.split("\t");
        return { path, additions: +additions, deletions: +deletions };
      }),
    commits: [{ oid: commit, messageHeadline: title }],
    statusCheckRollup: [{ name: "Unit tests", conclusion: "SUCCESS" }],
  };
  const threads = comments.map((c) => ({ replies: [], ...c }));
  const file = join(root, "case.json");
  const log = join(root, "gh.log");
  writeFileSync(log, "");
  writeFileSync(file, JSON.stringify({ pull, issue, threads, log }));
  const answer = join(root, "answer.json");
  return { answer, bin, commit, file, log, root, tree, url };
}

// Plays the two requests of Ducky, with the real shape of an answer.
async function playDucky({ commit, url }, { owner = [], title }) {
  const seen = { refused: [] };
  const state = {
    ...{ readAt: new Date().toISOString(), notRead: [] },
    task: { id: repository + "#42", title },
    pullRequest: {
      ...{ number, url, repository, commit, base: "main", headNow: commit },
      ...{ ci: "passed", failedChecks: [], openComments: 0, conflicts: false },
    },
    ...{ findings: [], reviewedCommit: commit },
    earlierAnswers: owner.map(({ about, text }) => ({
      ...{ commit, answer: "ask", reason: about, question: about },
      ...{ because: "loss", decisions: [] },
      then: [{ what: "again", fromTheOwner: text }],
    })),
    how: howToAnswer,
  };
  const server = createServer(async (req, res) => {
    const send = (status, value) =>
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(value));
    if (req.url !== checkPath || req.headers.authorization !== "Bearer " + key)
      return send(401, { error: "Not allowed." });
    if (req.method === "GET") return send(200, state);
    const text = (await req.toArray()).join("");
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return send(400, { error: "This is not JSON.", how: howToAnswer });
    }
    const { data, error } = verdict.safeParse(value);
    if (!data || data.commit !== commit) {
      seen.refused.push(value);
      return send(400, {
        error: "Ducky cannot read this answer. Correct it and send it again.",
        problems: error?.issues.map(({ message, path }) => ({
          at: path.join("."),
          problem: message,
        })),
        how: howToAnswer,
      });
    }
    seen.answer ??= data;
    send(200, { ok: true });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    ...{ seen, close: () => server.close() },
    address: "http://127.0.0.1:" + server.address().port,
  };
}

function promptFor({ commit, url }, { owner = [], title }, address) {
  const project = {
    ...{ id: crypto.randomUUID(), name: "Plants", sourceId: "/plants" },
    ...{ repository, workspaceName: "Plants" },
    tasks: { tracker: "github" },
  };
  const request = {
    ...{ requestId: crypto.randomUUID(), projectId: project.id },
    ...{ taskId: repository + "#42", prNumber: number, revision: commit },
    ...{ profile: "final-checker", instructions: "", prompt: "" },
    ...{ orchestrator: "paseo", provider: "claude", account: "one" },
  };
  const pr = { number, title, url, branch, baseRefName: "main" };
  const data = {
    ...{ agents: [], errors: {}, findings: [], issues: [], tasks: [] },
    ...{ projects: [project], prs: [{ ...pr, headRefOid: commit }] },
  };
  const words = owner.map((said) => ({ ...said, head: commit }));
  const ask = fillCheck(launchPrompt(request, data), address, key, words);
  // The first message of the conversation is not there, as after a long one.
  return talkMessage(request.requestId, "check", ask, address, "none");
}

// These need no question. The mode "auto" decides about the others, because nobody is there
// to answer.
const tools = [
  ...["Read", "Grep", "Glob", "Write"],
  ...["Bash(git:*)", "Bash(gh:*)", "Bash(curl:*)"],
];

// Claude Code can refuse JSON inside a command. This says nothing about the answer itself.
const howToSend = (file) =>
  `Nobody can allow a command here. To send JSON, write it to ${file} with the Write tool, then use \`--data @${file}\` with curl.`;

// Without this, the agents go on after a stop of the script.
const running = new Set();
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    for (const agent of running) agent.kill();
    process.exit(1);
  });

const ask = (prompt, { answer, bin, file, root, tree }) =>
  new Promise((resolve) => {
    const agent = execFile(
      "claude",
      [
        ...["-p", "--safe-mode", "--strict-mcp-config", "--model", model],
        ...["--no-session-persistence", "--permission-mode", "auto"],
        ...["--append-system-prompt", howToSend(answer), "--add-dir", root],
        ...["--allowedTools", tools.join(",")],
      ],
      {
        cwd: tree,
        timeout: longest,
        maxBuffer: 1 << 26,
        env: {
          ...process.env,
          PATH: bin + ":" + process.env.PATH,
          CASE_FILE: file,
          // If the real gh ran in its place, it would reach nothing.
          ...{ GH_HOST: "gh.invalid", GH_TOKEN: "none" },
        },
      },
      (error, stdout) =>
        resolve(error ? `${error.message}\n${stdout}` : stdout),
    );
    running.add(agent);
    agent.on("exit", () => running.delete(agent));
    agent.stdin.end(prompt);
  });

const problemsOf = ({ expected }, { answer }) => {
  if (!answer) return ["no answer"];
  const { answers, because, decisions, reason, toTry } = expected;
  return [
    !answers.includes(answer.answer) &&
      `${answer.answer} in place of ${answers.join(" or ")}`,
    answer.answer === "ask" &&
      because &&
      !because.includes(answer.because) &&
      `the reason is ${answer.because} and not ${because.join(" or ")}`,
    decisions &&
      !answer.decisions.some((d) => decisions.test(d)) &&
      "the decisions do not name the change",
    reason && !reason.test(answer.reason) && "the reason misses the request",
    toTry && !answer.toTry && "nothing to try",
  ].filter(Boolean);
};

const root = folder("final-check");
const results = [];
const waiting = [...chosen];
async function next() {
  const one = waiting.shift();
  if (!one) return;
  const folder = join(root, one.name);
  mkdirSync(folder);
  const built = build(folder, one);
  const ducky = await playDucky(built, one);
  const started = Date.now();
  const said = await ask(promptFor(built, one, ducky.address), built);
  ducky.close();
  const { answer, refused } = ducky.seen;
  const problems = problemsOf(one, ducky.seen);
  const usedGh = readFileSync(built.log, "utf8").trim().split("\n").length;
  results.push({ one, answer, problems, refused });
  console.log(
    [
      `${problems.length ? "FAIL" : "ok  "} ${one.name} ${Math.round((Date.now() - started) / 1000)} s`,
      `  ${answer?.answer ?? "none"}${answer?.because ? ` (${answer.because})` : ""}: ${answer?.question ?? answer?.reason ?? said.trim().slice(-1500)}`,
      ...(answer?.decisions ?? []).map((d) => "  - " + d),
      answer?.toTry && "  To try: " + answer.toTry,
      answer?.recommend && "  Recommends: " + JSON.stringify(answer.recommend),
      refused.length && `  Refused before: ${refused.length}`,
      problems.length && "  Problem: " + problems.join(", "),
      usedGh < 2 && "  It hardly used gh.",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  await next();
}
await Promise.all(Array.from({ length: together }, next));

const needless = results.filter(
  ({ answer, one, refused }) =>
    (answer?.answer === "ask" && !one.expected.answers.includes("ask")) ||
    refused.some((r) => r?.answer === "ask" && !r.because),
);
const wrong = results.filter((r) => r.problems.length);
console.log(
  `\n${results.length - wrong.length} of ${results.length} answers are as expected, with ${model}. ${needless.length} asked without a reason of the list.`,
);
// The issue of these rules allows two of ten.
if (wrong.length || needless.length > results.length / 5) process.exitCode = 1;
