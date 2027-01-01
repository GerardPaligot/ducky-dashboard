import "../testing/setup.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./app.fixture.ts";

const card = "browser/components/Card.tsx";
const names = ["away", "plans", "tasks"];

// Three invented proofs. Only `plans` looks for the text of the card.
function app() {
  const f = world();
  f.write("browser/main.tsx", `import "./components/Card.tsx";`);
  f.write(card, "<p>Open the plan</p>");
  for (const name of names) f.write(`proofs/${name}.mjs`);
  f.write("proofs/plans.mjs", `"Open the plan";`);
  const prove = (args: string[] = [], env?: NodeJS.ProcessEnv) => {
    const { status, stdout, stderr } = f.run("proof.mjs", args, env);
    const ran = [...stdout.matchAll(/^ok   (\S+) /gm)].map(([, name]) => name);
    return { status, stdout, stderr, ran: ran.sort() };
  };
  return { ...f, prove };
}

test("Only the proofs of the change run, on a new page, each with its reason", () => {
  const f = app();
  f.git({ changed: [card] });
  const { ran, status, stdout } = f.prove();
  assert.equal(status, 0);
  assert.deepEqual(ran, ["plans"]);
  assert.match(stdout, /^The change concerns 1 of 3 proofs:$/m);
  assert.match(
    stdout,
    new RegExp(`^  plans: “Open the plan” in ${card}$`, "m"),
  );
  assert.deepEqual(f.ran(), ["build"]);
});

test("A change that concerns no proof runs and builds nothing, and says so", () => {
  const f = app();
  f.git({ changed: ["docs/guide.md"] });
  const { ran, status, stdout } = f.prove();
  assert.equal(status, 0);
  assert.deepEqual(ran, []);
  assert.match(stdout, /^The change concerns no proof, so none ran\./m);
  assert.deepEqual(f.ran(), []);
});

test("Every proof runs when the change cannot say which, and the reason is there", () => {
  const f = app();
  f.git({ changed: ["package.json"] });
  const unknown = f.prove();
  assert.deepEqual(unknown.ran, names);
  assert.match(
    unknown.stdout,
    /^Every proof runs, because package\.json changed,/m,
  );
});

test("Every proof runs without a default branch", () => {
  const f = app();
  // It knows the files, and not the commit where the branch left.
  f.command(
    "git",
    `case "$*" in
  "rev-parse --path-format=absolute --git-common-dir") echo "${f.top}/repository" ;;
  "ls-files -z --cached --others"*) find . -name node_modules -prune -o -type f -print0 ;;
  *) exit 1 ;;
esac
`,
  );
  const { ran, status, stdout } = f.prove();
  assert.equal(status, 0);
  assert.deepEqual(ran, names);
  assert.match(stdout, /^Every proof runs, because Git cannot say what/m);
});

test("CI and `all` run every proof, whatever changed", () => {
  for (const [args, env] of [
    [[], { CI: "1" }],
    [["all"], {}],
  ] as const) {
    const f = app();
    f.git({ changed: [card] });
    const { ran, status, stdout } = f.prove([...args], env);
    assert.equal(status, 0);
    assert.deepEqual(ran, names);
    assert.doesNotMatch(stdout, /concerns|because/);
    // CI builds the page before.
    assert.deepEqual(f.ran(), "CI" in env ? [] : ["build"]);
  }
});

test("The named proofs run on the page that is there", () => {
  const f = app();
  assert.deepEqual(f.prove(["tasks", "away"]).ran, ["away", "tasks"]);
  assert.deepEqual(f.ran(), []);
});

test("A wrong name, and a name beside `all`, run nothing", () => {
  const f = app();
  for (const [args, reason] of [
    [["plans", "nothing"], /^No proof is named nothing\. Choose from: away, p/],
    [["all", "plans"], /^`all` runs every proof, so give no other name\./],
  ] as const) {
    const { ran, status, stderr } = f.prove([...args]);
    assert.equal(status, 1);
    assert.match(stderr, reason);
    assert.deepEqual(ran, []);
  }
});

test("A slow proof is named with the rules, and only CI refuses it", () => {
  const f = app();
  f.write("proofs/tasks.mjs", "await new Promise((r) => setTimeout(r, 400));");
  const slow = { DUCKY_SLOW_SECONDS: "0.1" };
  const named =
    /^Slow file: proofs\/tasks\.mjs took \d+\.\d s, .*quality\.md#proofs\.$/m;
  const bots = f.prove(["tasks"], slow);
  assert.equal(bots.status, 0);
  assert.match(bots.stdout, named);
  const ci = f.prove(["tasks"], { ...slow, DUCKY_FILE_SECONDS: "20" });
  assert.equal(ci.status, 1);
  assert.match(ci.stdout, named);
  assert.match(ci.stderr, /^proofs\/tasks\.mjs took .* in CI, .*#proofs\.$/m);
  // No second try.
  assert.deepEqual(ci.ran, ["tasks"]);
});

test("The proofs of a change that passed do not run again on the same files", () => {
  const f = app();
  f.git({ changed: [card] });
  assert.deepEqual(f.prove().ran, ["plans"]);
  const second = f.prove();
  assert.equal(second.status, 0);
  assert.deepEqual(second.ran, []);
  assert.match(second.stdout, /nothing ran again\. The proofs passed/);
  assert.deepEqual(f.prove(["--again"]).ran, ["plans"]);
  // The same files can give other proofs, when the default branch moved.
  f.git({ changed: [card, "proofs/tasks.mjs"] });
  assert.deepEqual(f.prove().ran, ["plans", "tasks"]);
  // One that failed runs again.
  f.write("proofs/plans.mjs", `"Open the plan"; process.exit(1);`);
  for (let i = 0; i < 2; i++) assert.equal(f.prove().status, 1);
});

test("After every proof passed, those of a change do not run on the same files", () => {
  const f = app();
  f.git({ changed: [card] });
  assert.deepEqual(f.prove(["all"]).ran, names);
  assert.deepEqual(f.prove().ran, []);
});

test("The proof that took longest in the last run starts among the first", () => {
  const f = world();
  // More than run together. The slow one is the smallest, so without a time it is last.
  const others = Array.from({ length: 13 }, (_, i) => `quick-${i}`);
  const log = `import { appendFileSync } from "node:fs";
appendFileSync("${f.top}/started", process.argv[1].match(/[\\w-]+(?=\\.mjs$)/)[0] + "\\n");
`;
  for (const name of others)
    f.write(`proofs/${name}.mjs`, log + "// It is larger than the slow one.\n");
  f.write("proofs/slow.mjs", log + "setTimeout(() => {}, 1500);");
  const place = () => {
    writeFileSync(f.top + "/started", "");
    assert.equal(f.run("proof.mjs", ["all", "--again"]).status, 0);
    const started = readFileSync(f.top + "/started", "utf8").split("\n");
    return started.indexOf("slow");
  };
  assert(place() > 7);
  assert(place() < 7);
});
