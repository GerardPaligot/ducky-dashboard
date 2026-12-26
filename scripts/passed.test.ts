import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("passed.mjs", import.meta.url));
const link = "https://github.com/sample/app/actions/runs/7";
const passed = {
  html_url: link,
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  path: ".github/workflows/ci.yml",
  repository: { id: 1 },
  head_repository: { id: 1 } as { id: number } | null,
};

// A small repository, and a gh that gives the recorded trees and the run.
function world(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "ducky-passed-"));
  t.after(() => rmSync(root, { recursive: true }));
  const app = join(root, "app");
  const bin = join(root, "bin");
  for (const path of [app, bin]) mkdirSync(path);
  const gh = (text: string) =>
    writeFileSync(join(bin, "gh"), "#!/bin/sh\n" + text, { mode: 0o755 });
  gh(`case "$2" in
  "repos/sample/app/actions/artifacts?name="*)
    cat "${root}/\${2##*=}" 2>/dev/null || echo '{"total_count":0,"artifacts":[]}' ;;
  repos/sample/app/actions/runs/7) cat "${root}/run" ;;
  *) exit 1 ;;
esac
`);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      { cwd: app, encoding: "utf8", stdio: "pipe" },
    ).trim();
  git("init", "-q");
  const commit = (text: string) => {
    writeFileSync(join(app, "page"), text);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "Change");
  };
  commit("one");
  return {
    gh,
    commit,
    // What the run of a pull request leaves on GitHub for the current files.
    record: (change: object = {}) => {
      const name = "tree-" + git("rev-parse", "HEAD^{tree}");
      const artifacts = [{ name, workflow_run: { id: 7 } }];
      writeFileSync(join(root, name), JSON.stringify({ artifacts }));
      writeFileSync(
        join(root, "run"),
        JSON.stringify({ ...passed, ...change }),
      );
    },
    run: () => {
      const output = join(root, "output");
      const summary = join(root, "summary");
      const { status, stdout } = spawnSync(process.execPath, [script], {
        cwd: app,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: bin + ":" + process.env.PATH,
          GITHUB_REPOSITORY: "sample/app",
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
        },
      });
      const read = (path: string) =>
        existsSync(path) ? readFileSync(path, "utf8") : "";
      return { status, stdout, output: read(output), summary: read(summary) };
    },
  };
}

function checksRun(f: ReturnType<typeof world>, reason: RegExp) {
  const { status, stdout, output, summary } = f.run();
  assert.equal(status, 0);
  assert.match(stdout, reason);
  assert.equal(output + summary, "");
}

test("A passed run with the same files is reused, with its link", (t) => {
  const f = world(t);
  f.record();
  f.commit("one");
  const { status, stdout, output, summary } = f.run();
  assert.equal(status, 0);
  assert.equal(output, `run=${link}\n`);
  assert.match(stdout, new RegExp("^::notice::.*" + link));
  assert.ok(summary.includes(link));
});

test("Other files are checked", (t) => {
  const f = world(t);
  f.record();
  f.commit("two");
  checksRun(f, /No pull request passed/);
});

for (const [name, change] of Object.entries({
  "failed run": { conclusion: "failure" },
  "cancelled run": { conclusion: "cancelled" },
  "run in progress": { status: "in_progress" },
  "run of a fork": { head_repository: { id: 2 } },
  "run of a deleted fork": { head_repository: null },
  "run of another workflow": { path: ".github/workflows/other.yml" },
  "run of a push": { event: "push" },
  "run without a repository": { repository: {}, head_repository: {} },
}))
  test(`A ${name} is not reused`, (t) => {
    const f = world(t);
    f.record(change);
    checksRun(f, /No pull request passed/);
  });

for (const [name, text] of Object.entries({
  "no answer": "exit 1",
  "an answer that is not JSON": "echo '<html></html>'",
  "an unexpected answer": "echo '{}'",
}))
  test(`With ${name} from GitHub, every check runs`, (t) => {
    const f = world(t);
    f.record();
    f.gh(text);
    checksRun(f, /no usable answer/);
  });
