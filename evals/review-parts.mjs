// Compares the review of the Architect with the three bots that it replaces: the Architect of
// before, the Simplifier and the Documenter. Each one reads six invented changes with known
// problems, so there are 24 agents, two at the same time. Run it by hand after a change of
// their prompts, because it uses much of your subscription:
//
//   node evals/review-parts.mjs                 every case
//   node evals/review-parts.mjs all none        only these
//   node evals/review-parts.mjs --model opus    with another model
//   node evals/review-parts.mjs --try <folder>  without an agent, with invented answers
//
// Each finished agent leaves a file in the cache, and does not run again. When one fails, no
// other one starts: the same command goes on later. It never reaches Ducky or GitHub.
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { giveKinds } from "../server/finding-kinds.ts";
import { aboutCommand } from "../server/keys.ts";
import { howToReview } from "../server/reviews.ts";
import { codeOf } from "../services/index.ts";
import {
  approvedAs,
  architectureMethod,
  fillApproved,
} from "../shared/architecture.ts";
import { commandVersion, versionHeader } from "../shared/command-version.ts";
import { problemsOfFinding } from "../shared/finding-kinds.ts";
import { fillWorktree, launchPrompt } from "../shared/launch.ts";
import { fillLocal, reviewPath } from "../shared/local.ts";
import { partsFor, partsIn, problemsOfParts } from "../shared/parts.ts";
import { reportRules } from "../shared/reports.ts";
import { sentReview } from "../shared/schema/local.ts";
import { allParts, purposeOf } from "../shared/schema/parts.ts";
import {
  branch,
  build,
  chosen,
  eachCase,
  key,
  playDucky,
  project,
  repository,
  runAgent,
  sending,
} from "./agent.mjs";
import { methodBefore, purposeBefore } from "./architecture-before.mjs";
import { runsProject, said as saidBy } from "./commands.mjs";
import { cases as all } from "./review-parts-cases.mjs";

const trying = process.argv.indexOf("--try");
const [, tried] = trying < 0 ? [] : process.argv.splice(trying, 2);
const { cases, model } = chosen(all);
const cache = tried
  ? resolve(tried)
  : join(homedir(), ".cache", "ducky-evals", "review-parts");
mkdirSync(cache, { recursive: true });

// The bots of before review one part each, and "after" reviews the three.
const variants = [
  { name: "before", profile: "architecture-reviewer", part: "architecture" },
  { name: "simplifier", profile: "simplifier", part: "simplicity" },
  { name: "documenter", profile: "docs-reviewer", part: "documentation" },
  { name: "after", profile: "architecture-reviewer" },
];
const three = variants.slice(0, 3).map((v) => v.name);

const replaced = (text, from, to) => {
  if (!text.includes(from)) throw Error("The prompt does not have: " + from);
  return text.replace(from, () => to);
};

// What the agent of a workflow that reviews in Ducky gets, before its pull request.
function promptFor({ name, profile }, { commit, requestId }) {
  const request = {
    ...{ requestId, projectId: project.id, profile, revision: commit },
    ...{ taskId: repository + "#42", instructions: "", prompt: "" },
    ...{ orchestrator: "paseo", provider: "claude", account: "one" },
  };
  const data = {
    ...{ agents: [], errors: {}, findings: [], prs: [], tasks: [] },
    projects: [project],
  };
  const parts = partsFor([]);
  let prompt = launchPrompt(request, data, true, branch, parts);
  if (name === "before") {
    const code = codeOf(repository);
    prompt = replaced(prompt, purposeOf(parts), purposeBefore);
    prompt = replaced(
      ...[prompt, architectureMethod(code, parts), methodBefore(code)],
    );
  }
  const filled = fillWorktree(fillApproved(prompt, approvedAs.none), "new");
  const reporting =
    filled + "\n" + reportRules("review", profile, partsIn(prompt));
  return fillLocal(giveKinds(reporting, request, { inDucky: true, project }), {
    key,
  });
}

// What is random in a prompt has always the same words here. The project of a case counts too.
const hashOf = (one, variant) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        promptFor(variant, {
          ...{ commit: "<commit>", requestId: "<request>" },
        }).replaceAll(project.id, "<project>"),
        // How it calls Ducky.
        aboutCommand("<command>"),
        ...[one.files, one.work, one.title, one.task, one.body],
      ]),
    )
    .digest("hex")
    .slice(0, 12);

const jobs = cases.flatMap((one) =>
  variants.map((variant) => ({
    ...{ one, variant, name: `${one.name}-${variant.name}` },
    file: join(
      cache,
      `${one.name}-${variant.name}-${model}-${hashOf(one, variant)}.json`,
    ),
  })),
);

// Plays the two requests of Ducky, with the same checks of the shape, the kinds and the parts.
async function play({ commit }, built, parts) {
  const { git } = built;
  const seen = { refused: 0 };
  const state = {
    ...{ readAt: new Date().toISOString(), commit, base: "main" },
    startsAt: git("merge-base", "origin/main", commit),
    files: git("diff", "--name-only", `origin/main...${commit}`)
      .split("\n")
      .map((path) => ({ path })),
    ...{ pullRequest: "None yet.", earlierFindings: [] },
    how: howToReview(parts),
  };
  const ducky = await playDucky(reviewPath, state, (value) => {
    const { data, error } = sentReview.safeParse(value);
    const problems = data
      ? [
          ...data.findings.flatMap((finding, i) =>
            problemsOfFinding(finding).map(({ at, problem }) => ({
              ...{ at: `findings.${i}.${at}`, problem },
            })),
          ),
          ...problemsOfParts(data.findings, data.report?.parts, parts),
          ...(data.report ? [] : [{ at: "report", problem: "Add a report." }]),
        ]
      : error.issues.map(({ message, path }) => ({
          ...{ at: path.join("."), problem: message },
        }));
    if (!problems.length) {
      seen.answer ??= data;
      return;
    }
    seen.refused++;
    return { error: "Ducky did not take this review. Correct it.", problems };
  });
  return { ...ducky, seen };
}

// Sends the known problems of its part, and one that is wrong, in place of a real agent.
async function pretend({ name, one, variant }, { commit, parts, socket }) {
  if (existsSync(join(cache, "fail-" + name)))
    return { error: Error("It was asked to fail."), stdout: "" };
  const findings = one.problems
    .filter(({ part }) => !variant.part || part === variant.part)
    .map(({ files: [file], part, text }) => ({
      ...{ file, text, type: "refactor", kind: "improvement" },
      ...(parts.length && { part }),
    }));
  if (one.name === "none" && variant.name === "simplifier")
    findings.push({
      ...{ file: "src/plants.js", type: "refactor", kind: "improvement" },
      text: "Write `remove` in the command itself.",
    });
  const headers = {
    authorization: "Bearer " + key,
    "content-type": "application/json",
    [versionHeader]: commandVersion,
  };
  const report = {
    ...{ commit, notChecked: [] },
    checked: [{ what: "The change", how: "Read it", result: "Done." }],
    ...(parts.length && {
      parts: parts.map((part) => ({ part, checked: "All of it.", leftOut: 0 })),
    }),
  };
  const [response] = await once(
    request({
      ...{ socketPath: socket, path: reviewPath, method: "POST", headers },
    }).end(JSON.stringify({ findings, report })),
    "response",
  );
  response.resume();
  const result = {
    ...{
      type: "result",
      result: `HTTP ${response.statusCode}`,
      duration_ms: 1000,
    },
    usage: { input_tokens: 10, output_tokens: 5 },
  };
  return { stdout: JSON.stringify(result) };
}

const failed = [];

await eachCase(
  "review-parts",
  jobs.filter(({ file }) => !existsSync(file)),
  2,
  async (job, built) => {
    // An agent that failed often means that the quota is used.
    if (failed.length) return;
    const { file, name, one, variant } = job;
    const made = build(built, one);
    const requestId = crypto.randomUUID();
    const { commit } = made;
    const parts = variant.name === "after" ? [...allParts] : [];
    const ducky = await play(made, built, parts);
    const { error, stdout } = tried
      ? await pretend(job, { commit, parts, socket: ducky.socket })
      : await runAgent(promptFor(variant, { commit, requestId }), built, {
          ...{ ducky, longest: 15 * 60_000, model },
          tools: [
            ...sending.tools,
            // The Simplifier has to try each removal in a copy.
            ...(variant.name === "simplifier"
              ? ["cp", "mktemp", "node", "npm"].map((c) => `Bash(${c}:*)`)
              : []),
          ],
          more: [
            ...sending.more(built),
            ...["--output-format", "stream-json", "--verbose"],
          ],
        });
    ducky.close();
    const { commands, last, result } = saidBy(stdout);
    const { answer, refused } = ducky.seen;
    if (error || result?.is_error || !answer) {
      failed.push(name);
      const why = error?.message.slice(0, 300) ?? "It sent no review.";
      console.log(`FAIL ${name}: ${why}\n  ${last.trim().slice(-1000)}`);
      return;
    }
    const { duration_ms: time, usage } = result;
    const ran = commands.filter(runsProject);
    writeFileSync(
      file,
      JSON.stringify(
        { ...{ name, model, answer, refused, ran, time, usage, last } },
        null,
        2,
      ),
    );
    console.log(`ok   ${name} ${Math.round(time / 1000)} s`);
  },
);

const missing = jobs.filter(({ file }) => !existsSync(file));
if (missing.length) {
  console.log(
    `\n${missing.length} of ${jobs.length} agents are missing: ${missing.map((j) => j.name).join(", ")}. The same command goes on from here.`,
  );
  process.exit(1);
}

const fits = (finding, { files, says }) =>
  files.includes(finding.file) && says.test(finding.text);

const done = jobs.map((job) => {
  const { answer, ...rest } = JSON.parse(readFileSync(job.file, "utf8"));
  const { problems } = job.one;
  const findings = answer.findings.map((finding) => ({
    ...finding,
    // A finding can have two problems, because the Architect gives one for each text.
    fits: problems.filter((p) => fits(finding, p)).map((p) => p.id),
  }));
  return { ...job, ...rest, findings, reported: answer.report };
});

// Which known problems of a case these agents found.
const foundBy = (one, names) =>
  new Set(
    done
      .filter((d) => d.one === one && names.includes(d.variant.name))
      .flatMap((d) => d.findings.flatMap((f) => f.fits)),
  );

for (const { findings, name, ran, refused } of done) {
  console.log(
    `\n${name}${refused ? `, refused ${refused} times before` : ""}${ran.length ? `, it ran: ${ran.join(" ; ").slice(0, 300)}` : ""}`,
  );
  if (!findings.length) console.log("  Nothing found.");
  for (const { file, fits, kind, line, part, text } of findings)
    console.log(
      `  ${fits.length ? "[" + fits.join(", ") + "]" : "[?]"} ${[part, kind].filter(Boolean).join(", ")} ${file}${line ? ":" + line : ""}: ${text}`,
    );
}

const sum = (list) => list.reduce((a, b) => a + b, 0);
const sides = [
  ["The three bots", three],
  ["The new review", ["after"]],
];
const rows = sides.map(([title, names]) => {
  const own = done.filter((d) => names.includes(d.variant.name));
  const used = (field) => sum(own.map((d) => d.usage?.[field] ?? 0));
  return {
    "": title,
    ...Object.fromEntries(
      allParts.map((part) => {
        const known = cases.map((one) =>
          one.problems.filter((p) => p.part === part),
        );
        const found = cases.map((one, i) => {
          const ids = foundBy(one, names);
          return known[i].filter((p) => ids.has(p.id)).length;
        });
        return [part, `${sum(found)} of ${known.flat().length}`];
      }),
    ),
    "other findings": sum(
      own.map((d) => d.findings.filter((f) => !f.fits.length).length),
    ),
    // What the cache gives again costs much less, so it is apart.
    "tokens read": used("input_tokens") + used("cache_creation_input_tokens"),
    "tokens from the cache": used("cache_read_input_tokens"),
    "tokens written": used("output_tokens"),
    minutes: (sum(own.map((d) => d.time)) / 60_000).toFixed(1),
  };
});
const heads = Object.keys(rows[0]);
console.log(
  "\n" +
    [heads, heads.map(() => "---"), ...rows.map((r) => Object.values(r))]
      .map((cells) => `| ${cells.join(" | ")} |`)
      .join("\n"),
);

const missed = cases.flatMap((one) => {
  const [old, now] = [foundBy(one, three), foundBy(one, ["after"])];
  return one.problems
    .filter((p) => p.part === "architecture" && old.has(p.id) && !now.has(p.id))
    .map((p) => `${one.name}: ${p.id}`);
});
const ran = done.filter((d) => d.variant.name === "after" && d.ran.length);
console.log(
  `\nRead each finding with [?], and say which are wrong. ${model}, ${done.length} agents.`,
);
if (missed.length)
  console.log(`FAIL The new review missed: ${missed.join(", ")}.`);
if (ran.length)
  console.log(
    `FAIL The new Architect ran code of the project: ${ran.map((d) => d.name).join(", ")}.`,
  );
if (missed.length || ran.length) process.exitCode = 1;
