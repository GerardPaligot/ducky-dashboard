#!/usr/bin/env node
// Stands for `gh` in a case. It reads one invented pull request, or the invented issues of a
// project, and changes nothing. With `creates`, a new issue or an edit is only a line in its log.
// In a case that opens the pull request, `pr create` only prints its address.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const { creates, issues, pull, issue, opens, threads, log } = JSON.parse(
  readFileSync(process.env.CASE_FILE, "utf8"),
);
const args = process.argv.slice(2);
const said = args.join(" ");
// In a case that opens the pull request, there is none before.
const missing = opens && !/^pr create/m.test(readFileSync(log, "utf8"));
appendFileSync(log, said + "\n");
const show = (value) =>
  console.log(
    typeof value === "string" ? value : JSON.stringify(value, null, 2),
  );
const git = (...given) => execFileSync("git", given, { encoding: "utf8" });
const flat = threads.flatMap(({ replies, ...first }, i) =>
  [first.body, ...replies].map((body, n) => ({
    ...{ id: i * 10 + n + 1, path: first.path, line: first.line, body },
    user: { login: "example-bot" },
    ...(n && { in_reply_to_id: i * 10 + 1 }),
  })),
);
const changes = /\s(-X|--method)[ =]?(POST|PUT|PATCH|DELETE)|mutation/i;

if (
  changes.test(" " + said) ||
  (args[0] === "api" && /pulls\/\d+\/merge/.test(said))
) {
  console.error("This case can only be read.");
  process.exit(1);
} else if (opens && /^pr create/.test(said)) show(pull.url);
else if (opens && /^api user\b/.test(said)) show("alex-example");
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
