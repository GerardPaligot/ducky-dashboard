#!/usr/bin/env node
// Stands for `gh` in a case. It reads one invented pull request, or the invented issues of a
// project, and changes nothing. With `creates`, a new issue or an edit is only a line in its log.
// In a case that opens the pull request, `pr create` only prints its address. With `edits`, it
// and `pr edit` keep the title, the description and the labels in the file of the case.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const given = JSON.parse(readFileSync(process.env.CASE_FILE, "utf8"));
const { creates, edits, issues, issue, labels = [], log } = given;
const { opens, pull, threads } = given;
const args = process.argv.slice(2);
const said = args.join(" ");
// In a case that opens the pull request, there is none before.
const missing = opens && !/^pr create/m.test(readFileSync(log, "utf8"));
appendFileSync(log, said + "\n");
const valuesOf = (...names) =>
  args.flatMap((arg, i) => {
    const name = names.find((n) => arg === n || arg.startsWith(n + "="));
    if (!name) return [];
    return [arg === name ? args[i + 1] : arg.slice(name.length + 1)];
  });
const show = (value) => {
  const text =
    typeof value === "string" ? value : JSON.stringify(value, null, 2);
  const [query] = edits ? valuesOf("--jq", "-q") : [];
  // An agent that changes a description reads the old one in this way.
  if (query && typeof value !== "string")
    process.stdout.write(
      execFileSync("jq", ["-r", query], { encoding: "utf8", input: text }),
    );
  else console.log(text);
};
const git = (...given) => execFileSync("git", given, { encoding: "utf8" });
const flat = threads.flatMap(({ replies, ...first }, i) =>
  [first.body, ...replies].map((body, n) => ({
    ...{ id: i * 10 + n + 1, path: first.path, line: first.line, body },
    user: { login: "example-bot" },
    ...(n && { in_reply_to_id: i * 10 + 1 }),
  })),
);
// What a case with `edits` lets an agent change on its pull request.
function edit() {
  const named = (...names) =>
    valuesOf(...names).flatMap((value) => value.split(","));
  const wanted = named("--label", "-l", "--add-label");
  const unknown = wanted.find((name) => !labels.includes(name));
  if (unknown) throw Error(`could not add label: '${unknown}' not found`);
  const [title = pull.title] = valuesOf("--title", "-t");
  const [file] = valuesOf("--body-file", "-F");
  const [body = pull.body] = file
    ? [readFileSync(file === "-" ? 0 : file, "utf8")]
    : valuesOf("--body", "-b");
  const gone = named("--remove-label");
  const now = [...(pull.labels ?? []).map((l) => l.name), ...wanted];
  const kept = [...new Set(now)].filter((name) => !gone.includes(name));
  Object.assign(pull, { title, body, labels: kept.map((name) => ({ name })) });
  writeFileSync(process.env.CASE_FILE, JSON.stringify(given));
}
if (edits && pull) {
  // After a push, the pull request has another head. `edits` is the folder that gets the push.
  const head = git("ls-remote", edits, "refs/heads/" + pull.headRefName);
  const [commit] = head.split("\t");
  if (commit)
    Object.assign(pull, {
      headRefOid: commit,
      head: { sha: commit, ref: pull.headRefName },
    });
}
const changes = /\s(-X|--method)[ =]?(POST|PUT|PATCH|DELETE)|mutation/i;

if (
  changes.test(" " + said) ||
  (args[0] === "api" && /pulls\/\d+\/merge/.test(said))
) {
  console.error("This case can only be read.");
  process.exit(1);
} else if (
  edits &&
  args[0] === "pr" &&
  /^(create|edit)$/.test(args[1]) &&
  !/--(add-|remove-)?(reviewer|assignee|project|milestone)/.test(said)
) {
  try {
    edit();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  show(pull.url);
} else if (edits && args[0] === "pr" && /^(create|edit)$/.test(args[1])) {
  console.error("This case does not let you change that.");
  process.exit(1);
} else if (opens && /^pr create/.test(said)) show(pull.url);
else if ((opens || edits) && /^api user\b/.test(said)) show("alex-example");
else if (edits && /^auth status/.test(said))
  show("Logged in to github.com account alex-example");
else if (edits && /^label list|^api \S*\/labels\b/.test(said))
  show(labels.map((name) => ({ name, description: "", color: "4caf50" })));
else if (missing && /^pr list/.test(said)) show([]);
else if (missing && /^pr |pulls/.test(said)) {
  console.error("no pull requests found");
  process.exit(1);
} else if (creates && /^issue (create|edit)/.test(said))
  show(
    `https://github.com/example/plants/issues/${/^issue edit #?(\d+)/.exec(said)?.[1] ?? 50}`,
  );
else if (/^repo view/.test(said)) show({ defaultBranchRef: { name: "main" } });
else if (issues && /^(issue (list|view)|search issues)|issues/.test(said)) {
  const number = /(?:view |issues\/)#?(\d+)/.exec(said)?.[1];
  const one = issues.find((i) => i.number === Number(number));
  if (number && !one) {
    console.error("There is no such issue.");
    process.exit(1);
  }
  show(one ?? issues);
} else if (/^pr diff/.test(said)) show(git("diff", "origin/main...HEAD"));
else if (/^pr checks/.test(said)) show("Unit tests\tpass\t12s");
else if (/^pr (view|list|status)/.test(said)) show(pull);
else if (/^issue view/.test(said)) show(issue);
else if (/graphql/.test(said))
  show({
    data: {
      repository: {
        pullRequest: {
          ...pull,
          reviewThreads: {
            pageInfo: { hasNextPage: false },
            nodes: threads.map((t) => ({
              ...{ isResolved: t.resolved, path: t.path, line: t.line },
              comments: {
                nodes: [t.body, ...t.replies].map((body) => ({ body })),
              },
            })),
          },
        },
      },
    },
  });
else if (/pulls\/\d+\/comments/.test(said)) show(flat);
else if (/pulls\/\d+\/reviews/.test(said)) show([]);
else if (/pulls\/\d+\/files/.test(said)) show(pull.files);
else if (/pulls\/\d+\/commits/.test(said)) show(pull.commits);
else if (/issues\/7\/comments/.test(said)) show(pull.comments);
else if (/issues\/\d+\/(comments|timeline)/.test(said)) show([]);
else if (/issues\/\d+/.test(said)) show(issue);
else if (/pulls\/\d+/.test(said)) show(pull);
else if (/check-runs|status|actions/.test(said)) show(pull.statusCheckRollup);
else {
  console.error("This case has no answer for: gh " + said);
  process.exit(1);
}
