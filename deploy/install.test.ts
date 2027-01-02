import "../testing/setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { chromium } from "playwright-core";
import { mainAnswer, paseoProviders } from "../server/fixture.ts";
import { skip, until } from "./release.fixture.ts";
import { pretendMac, worktree } from "./setup.fixture.ts";

// The version of this worktree, its real build and a real page. Only GitHub, npm, launchd and
// the agent tool are pretend.
async function world(t: TestContext) {
  const mac = await pretendMac(t);
  const { root, home, bin } = mac;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      { cwd, encoding: "utf8", stdio: "pipe" },
    ).trim();
  const real = execFileSync("/usr/bin/which", ["git"], { encoding: "utf8" });
  // Every command that starts, by its name.
  const commands = join(root, "commands");
  const record = (name: string) => `echo "${name} $*" >>'${commands}'`;
  // The service of the repository of the owner is a folder of this test.
  const remote = join(root, "app.git");
  mac.script(
    "git",
    `${record("git")}
case " $* " in *" fetch "*) set -- -c 'url.${remote}.insteadOf=https://github.com/example/app.git' "$@" ;; esac
exec '${real.trim()}' "$@"`,
  );

  // The commit has what the owner would push.
  const ducky = join(root, "ducky");
  mkdirSync(ducky);
  const files = git(
    worktree,
    ...["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  );
  for (const path of files.split("\0").filter(Boolean)) {
    if (!existsSync(join(worktree, path))) continue;
    mkdirSync(dirname(join(ducky, path)), { recursive: true });
    cpSync(join(worktree, path), join(ducky, path), {
      recursive: true,
      verbatimSymlinks: true,
    });
  }
  git(ducky, "init", "-q");
  // Its own .gitignore names a folder, and here it is a link.
  writeFileSync(join(ducky, ".git/info/exclude"), "node_modules\n");
  const commit = (message: string) => {
    git(ducky, "add", "-A");
    git(ducky, "commit", "-q", "--allow-empty", "-m", message);
    return git(ducky, "rev-parse", "HEAD");
  };
  const oids = [commit("First")];
  const publish = () =>
    writeFileSync(
      join(root, "main.json"),
      JSON.stringify(
        mainAnswer(
          oids.map((oid) => ({
            ...{ oid, state: "SUCCESS", title: "Change" },
            services: git(ducky, "rev-parse", oid + ":deploy/mac-services.mjs"),
            gateway: git(ducky, "rev-parse", oid + ":deploy/gateway"),
          })),
        ),
      ),
    );
  publish();
  symlinkSync(join(worktree, "node_modules"), join(ducky, "node_modules"));

  // The repository of the owner.
  const app = join(home, "projects/app");
  mkdirSync(app, { recursive: true });
  git(root, "init", "-q", "--bare", "-b", "trunk", remote);
  git(app, "init", "-q", "-b", "trunk");
  git(app, "commit", "-q", "--allow-empty", "-m", "Start");
  git(app, "push", "-q", remote, "trunk");
  git(app, "remote", "add", "origin", "https://github.com/example/app.git");
  git(app, "update-ref", "refs/remotes/origin/trunk", "HEAD");
  git(
    app,
    ...["symbolic-ref", "refs/remotes/origin/HEAD"],
    "refs/remotes/origin/trunk",
  );

  mac.script(
    "npm",
    `${record("npm")}
case "$1 $2" in
  "ci "*) ln -s '${worktree}/node_modules' node_modules ;;
  "run build") node node_modules/vite/bin/vite.js build && exec node scripts/pack-dashboard.mjs ;;
  "prune "*) ;;
  *) exit 1 ;;
esac`,
  );
  mac.script(
    "gh",
    `${record("gh")}
case "$*" in
  *tarball*) exec git -C '${ducky}' archive --prefix=sample/ --format=tar.gz "\${2##*/}" ;;
  *"history(first: 100)"*) cat '${root}/main.json' ;;
  auth*|--version) ;;
  *) exec node '${root}/hub.mjs' "$@" ;;
esac`,
  );
  // One issue, in the answers that the other tests use.
  writeFileSync(
    join(root, "hub.mjs"),
    `import { hub } from ${JSON.stringify(join(worktree, "services/github/hub.fixture.ts"))};
const github = hub();
github.add("example/app", 0, 1);
console.log(JSON.stringify(await github.run("gh", process.argv.slice(2))));
`,
  );
  // One project, and the agents that Ducky starts.
  const started = join(root, "started.json");
  writeFileSync(started, "[]");
  mac.tool(
    "paseo",
    `#!${process.execPath}
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(commands)}, "paseo " + args[0] + " " + args[1] + "\\n");
const option = (name) => args[args.indexOf(name) + 1];
const started = JSON.parse(readFileSync(${JSON.stringify(started)}, "utf8"));
const at = new Date().toISOString();
const base = { workspaceId: "base", project: "App", name: "Base", cwd: ${JSON.stringify(app)} };
const made = { workspaceId: "made", project: "App", name: "Made", cwd: ${JSON.stringify(join(root, "made"))} };
const providers = ${JSON.stringify(
      Object.fromEntries(
        ["claude", "codex"].map((id) => [
          id,
          paseoProviders(["provider", "diagnose", id]),
        ]),
      ),
    )};
const answer = () => {
  const [first, second] = args;
  if (first === "provider") return second === "ls" ? ${JSON.stringify(paseoProviders(["provider", "ls"]).valueOf())}.filter((p) => providers[p.provider]) : second === "models" ? [] : providers[args[2]];
  if (first === "project") return [{ projectId: "app", kind: "git", path: base.cwd, name: "App" }];
  if (first === "workspace" && second === "ls") return started.length ? [base, made] : [base];
  if (first === "workspace") return { ...made, background: false, isolation: "worktree" };
  if (first === "daemon") return { serverId: "sample" };
  if (first === "ls") return started;
  if (first === "run") {
    const labels = Object.fromEntries(args.filter((_, i) => args[i - 1] === "--label").map((l) => l.split("=")));
    writeFileSync(${JSON.stringify(started)}, JSON.stringify([...started, { id: "agent-1", name: option("--title"), provider: "codex", status: "running", workspaceId: "made", updatedAt: at, cwd: made.cwd, labels }]));
    return { agentId: "agent-1", workspaceId: "made" };
  }
  process.exit(1);
};
console.log(JSON.stringify(answer()));
`,
  );
  // A bare name in the PATH of the owner must never start.
  mac.script("asana-cli", record("asana-cli"));
  return {
    ...mac,
    ducky,
    commands: () => readFileSync(commands, "utf8"),
    started: () =>
      JSON.parse(readFileSync(started, "utf8")) as { name: string }[],
    update(change: (page: string) => string) {
      const file = join(ducky, "browser/index.html");
      writeFileSync(file, change(readFileSync(file, "utf8")));
      oids.unshift(commit("Second"));
      publish();
      return oids[0];
    },
    first: oids[0],
    bin,
  };
}

test(
  "A newcomer installs Ducky, adds a project, starts an agent and updates",
  { skip },
  async (t) => {
    const w = await world(t);
    const setup = w.start(join(w.ducky, "deploy/setup.mjs"), []);
    const { ok, text } = await setup.done;
    const log = () =>
      existsSync(join(w.live, "server.log"))
        ? readFileSync(join(w.live, "server.log"), "utf8")
        : "";
    assert.ok(ok, text + log());
    const address = text.match(/Ducky is ready at (\S+)/)![1];
    assert.equal(w.current(), w.first);

    const browser = await chromium.launch({
      channel: "chrome",
      // Chrome cannot make its own sandbox in the one of the tests.
      chromiumSandbox: false,
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(30_000);
    const button = (name: string | RegExp) =>
      page.getByRole("button", { name, exact: typeof name === "string" });
    const dialog = page.getByRole("dialog");
    await page.goto(address);
    await button(/^Add a project/).click();
    await dialog.getByRole("button", { name: "projects" }).click();
    await dialog.getByRole("button", { name: /^app Git repository/ }).click();
    await button("Add").click();
    await dialog.waitFor({ state: "hidden" });

    await button(/^Issue 1/)
      .first()
      .click();
    await dialog.getByRole("button", { name: /^(Start|New agent)$/ }).click();
    await button(/^Create a bot/).click();
    await button("Create bot").click();
    await button("Start Executor").click();
    await dialog.getByText("1 agent is working").waitFor();
    assert.deepEqual(
      w.started().map(({ name }) => name),
      ["#1 · Executor"],
    );
    await page.keyboard.press("Escape");

    const second = w.update((html) =>
      html.replace("</head>", '<meta name="sample" content="2" /></head>'),
    );
    // Ducky asks GitHub every five minutes, and at its start. A repair starts it again.
    const repaired = await w.start(join(w.ducky, "deploy/setup.mjs"), []).done;
    assert.ok(repaired.ok, repaired.text);
    assert.equal(w.current(), w.first);
    await page.goto(address + "#updates");
    await page.reload();
    await button("Update").click();
    await button("Confirm update").click();
    const progress = () =>
      JSON.parse(readFileSync(join(w.live, "update.json"), "utf8")) as {
        commit: string;
        step: string;
      };
    await until(
      () =>
        progress().commit === second &&
        ["done", "failed"].includes(progress().step),
    );
    const said = join(w.live, "update-output.log");
    assert.equal(progress().step, "done", readFileSync(said, "utf8"));
    assert.equal(w.current(), second);
    assert.match(await w.page(), /name="sample" content="2"/);

    assert.doesNotMatch(w.commands(), /asana-cli/);
    const { homedir } = userInfo();
    const own = [log(), w.commands(), readFileSync(w.plist("server"), "utf8")];
    assert.ok(!own.join("\n").includes(homedir + "/.ducky"));
    assert.ok(!own.join("\n").includes(homedir + "/Library"));
  },
);
