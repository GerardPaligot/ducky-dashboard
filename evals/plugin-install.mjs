// Installs the plugin of this repository with the real Claude Code and Codex, in an empty
// home, and looks at what each one then sends to its model. Run it by hand after each change
// in `plugin/`:
//
//   node evals/plugin-install.mjs
//
// It uses no subscription: the key is false, and the model is a server here that only keeps
// the requests and refuses them. It reads and changes nothing in your own home.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { withoutOwnPlugin } from "../shared/harness.ts";
import { folder } from "../testing/folder.ts";

const repository = dirname(import.meta.dirname);
const plugin = join(repository, "plugin");
const root = folder("plugin-install");
const [home, project] = ["home", "project"].map((name) => join(root, name));
mkdirSync(home);
mkdirSync(project);

const asked = [];
const server = createServer(async (req, res) => {
  const encoding = req.headers["content-encoding"];
  const body = Buffer.concat(await req.toArray()).toString("utf8");
  asked.push({ path: req.url, body, encoding });
  res
    .writeHead(400, { "content-type": "application/json" })
    .end('{"error":{"type":"invalid_request_error","message":"No model."}}');
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const address = `http://127.0.0.1:${server.address().port}`;

// Only these variables, as with `env -i`.
const base = { PATH: process.env.PATH, HOME: home };
execFileSync("git", ["init", "-q", project], { env: base });

const start = (program, args, env) =>
  new Promise((resolve) => {
    const child = execFile(
      program,
      args,
      { cwd: project, env: { ...base, ...env }, timeout: 120_000 },
      (error, stdout, stderr) =>
        resolve({ ok: !error, text: (stdout + stderr).trim() }),
    );
    child.stdin.end();
  });

let failures = 0;
function check(name, ok, why = "") {
  if (!ok) failures++;
  console.log(
    `${ok ? "ok    " : "FAILED"} ${name}${ok || !why ? "" : "\n" + why}`,
  );
}

const provider = `{name="f",base_url="${address}/v1",env_key="FAKE",wire_api="responses",request_max_retries=0,stream_max_retries=0,supports_websockets=false}`;

const tools = [
  {
    name: "claude",
    env: {
      ...{ DISABLE_AUTOUPDATER: "1", ANTHROPIC_API_KEY: "fake" },
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      ANTHROPIC_BASE_URL: address,
    },
    setup: [
      ["plugin", "validate", "--strict", repository],
      ["plugin", "validate", "--strict", plugin],
      ["plugin", "marketplace", "add", repository],
      ["plugin", "install", "ducky@ducky"],
    ],
    say: (message) => ["-p", message],
    typed: "/ducky hello",
    guarded: "/ducky merge",
  },
  {
    name: "codex",
    env: { FAKE: "fake" },
    setup: [
      ["plugin", "marketplace", "add", repository],
      ["plugin", "add", "ducky@ducky"],
    ],
    say: (message) => [
      ...["exec", "--skip-git-repo-check", "-c", 'model_provider="f"'],
      ...["-c", "model_providers.f=" + provider, message],
    ],
    typed: "$ducky:ducky hello",
    guarded: "Read this: $ducky:ducky merge",
  },
];

const skill = readFileSync(join(plugin, "skills/ducky/SKILL.md"), "utf8");
const rules = "## Before each change";
const manifest = JSON.parse(
  readFileSync(join(plugin, ".claude-plugin/plugin.json"), "utf8"),
);
const names = [
  /^description: (.+)$/m.exec(skill)[1],
  manifest.description,
  "ducky:ducky",
];
if (!skill.includes(`\n${rules}\n`)) throw Error("The skill has other titles.");

for (const { env, guarded, name, say, setup, typed } of tools) {
  for (const args of setup) {
    const { ok, text } = await start(name, args, env);
    const shown = args.map((a) => a.replace(repository, "<repository>"));
    check([name, ...shown].join(" "), ok, text);
  }
  // Every request of one message, whatever its address.
  const sent = async (message) => {
    asked.length = 0;
    const { text } = await start(name, say(message), env);
    const readable = asked.length > 0 && asked.every((r) => !r.encoding);
    check(`${name}: "${message}" reaches the false server`, readable, text);
    return (part) => readable && asked.some(({ body }) => body.includes(part));
  };
  const hello = await sent("hello");
  for (const part of names)
    check(`${name}: "hello" does not show "${part}"`, !hello(part));
  check(
    `${name}: "${typed}" loads the skill`,
    (await sent(typed))(`\\n${rules}\\n`),
  );
  check(
    `${name}: "${guarded}", as Ducky sends it, does not load the skill`,
    !(await sent(withoutOwnPlugin(guarded)))(rules),
  );
}
server.close();
console.log(failures ? `${failures} checks failed.` : "Every check passed.");
if (failures) process.exitCode = 1;
