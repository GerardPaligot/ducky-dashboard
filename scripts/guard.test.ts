import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

// Every process here ends by itself after 40 s, so that a failed test leaves nothing.
const life = 40;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(what: string, is: () => boolean, seconds = 20) {
  const end = Date.now() + seconds * 1000;
  while (!is()) {
    assert.ok(Date.now() < end, `${what} after ${seconds} s`);
    await sleep(50);
  }
}

// Files that write the number of their process, and of what they start.
function repository() {
  const f = world();
  const noted = join(f.top, "pids");
  const start = `
    import { spawn } from "node:child_process";
    import { appendFileSync, existsSync } from "node:fs";
    const note = (name, pid) =>
      appendFileSync(${JSON.stringify(noted)}, name + " " + pid + "\\n");
    const start = (name, command, args, options) => {
      const child = spawn(command, args, { stdio: "ignore", ...options });
      child.unref();
      note(name, child.pid);
    };
    note("file", process.pid);
    note("root", process.ppid);
    const stay = () => setTimeout(() => {}, ${life * 1000});`;
  const all = () =>
    (existsSync(noted) ? readFileSync(noted, "utf8") : "")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .map(([name, pid]) => ({ name, pid: Number(pid) }));
  const pids = (name?: string) =>
    all()
      .filter((one) => !name || one.name === name)
      .map(({ pid }) => pid);
  return {
    ...f,
    pids,
    // The text of a file that does this after it wrote its number.
    text: (code: string) => start + code,
    noted: (count: number, ...names: string[]) =>
      until("Not everything started", () =>
        names.length
          ? names.every((name) => pids(name).length >= count)
          : all().length >= count,
      ),
    gone: () =>
      until(
        "Something still runs",
        () => !all().some(({ pid }) => alive(pid)),
        10,
      ),
  };
}

const loops = `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${life * 1000});`;
const ignores = `process.on("SIGTERM", () => {}); stay();`;
const serves = `
  start("server", "sleep", ["${life}"], { detached: true });
  stay();`;

const own: ReturnType<typeof spawn>[] = [];
// A process of the test, which is not of any run.
function other(command = "sleep", args = [String(life)]) {
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.unref();
  own.push(child);
  return child.pid!;
}
process.on("exit", () => own.forEach((child) => child.kill("SIGKILL")));

// They mostly wait.
describe("The guard of a run", { concurrency: 4 }, () => {
  for (const named of [false, true])
    test(`Nothing goes on after a killed run of ${named ? "named files" : "every test"}`, async () => {
      const f = repository();
      const texts = { loops, ignores, serves };
      for (const [name, code] of Object.entries(texts))
        f.write(`server/${name}.test.ts`, f.text(code));
      const files = Object.keys(texts).map((name) => `server/${name}.test.ts`);
      const run = f.start("test.mjs", named ? files : []);
      await f.noted(3, "file");
      await f.noted(1, "server");
      const [guard] = parents(f.pids("root"));
      run.child.kill("SIGKILL");
      await f.gone();
      await until("The guard runs", () => !alive(guard), 10);
    });

  test("Nothing goes on after the whole group of a run was killed", async () => {
    const f = repository();
    f.write("server/ignores.test.ts", f.text(ignores));
    f.write(
      "scripts/group.mjs",
      `import { spawn } from "node:child_process";
       const { pid } = spawn(process.execPath, ["scripts/test.mjs", "server/ignores.test.ts"], { detached: true, stdio: "ignore" });
       console.log("Group: " + pid);`,
    );
    const run = f.start("group.mjs");
    await f.noted(1, "file");
    process.kill(-Number(run.output().match(/Group: (\d+)/)![1]), "SIGKILL");
    await f.gone();
  });

  test("What lost its starter ends with the run", async () => {
    const f = repository();
    // The first one has the mark of the run. The system can hide the one of the others: the
    // second is in the group of the tests, and the third was seen with its starter.
    const server = `setTimeout(() => {}, ${life * 1000})`;
    const starter = `
    const { spawn } = require("node:child_process");
    const { pid } = spawn(process.execPath, ["-e", ${JSON.stringify(server)}], { detached: true, stdio: "ignore" });
    require("node:fs").appendFileSync(process.argv[1], "left " + pid + "\\n");
    process.exit();`;
    const pids = join(f.top, "pids");
    f.write(
      "server/leaves.test.ts",
      f.text(`
      start("starter", process.execPath, ["-e", ${JSON.stringify(starter)}, ${JSON.stringify(pids)}], { detached: true });
      const shell = (wait) => ["-c", "sleep ${life} & echo left $! >> '${pids}'; sleep " + wait];
      start("starter", "sh", shell(0));
      start("starter", "sh", shell(3), { detached: true });
      stay();`),
    );
    const run = f.start("test.mjs", ["server/leaves.test.ts"]);
    await f.noted(3, "left");
    await until("A starter runs", () => !f.pids("starter").some(alive));
    assert.ok(f.pids("left").every(alive));
    run.child.kill("SIGKILL");
    await f.gone();
  });

  test("The tests end after their check was killed", async () => {
    const f = repository();
    f.write("server/ignores.test.ts", f.text(ignores));
    f.command(
      "npm",
      `[ "$3" = test ] || exit 0\nexec "${process.execPath}" scripts/test.mjs\n`,
    );
    const check = f.start("check.mjs", ["all"]);
    await f.noted(1, "file");
    check.child.kill("SIGKILL");
    await f.gone();
  });

  for (const [kind, name, file] of [
    ["test", "server/ignores.test.ts", "server/ignores.test.ts"],
    ["proof", "ignores", "proofs/ignores.mjs"],
  ])
    test(`The ${kind}s end after their npm was killed, and go on after another starter`, async () => {
      for (const npm of [true, false]) {
        const f = repository();
        f.write(file, f.text(ignores));
        f.write(
          "scripts/npm.mjs",
          `import { spawn } from "node:child_process";
       spawn(process.execPath, ["scripts/${kind}.mjs", "${name}"], { stdio: "ignore", env: { ...process.env, ${npm ? `npm_lifecycle_event: "${kind}"` : ""} } });`,
        );
        const run = f.start("npm.mjs");
        await f.noted(1, "file");
        run.child.kill("SIGKILL");
        if (npm) await f.gone();
        else {
          await sleep(3000);
          const [guard] = parents(f.pids("root"));
          const [runner] = parents([guard]);
          assert.ok(f.pids().every(alive));
          process.kill(runner, "SIGKILL");
          await f.gone();
        }
      }
    });

  test("A killed run stops nothing of another run, nor of anybody else", async () => {
    const [one, two] = [repository(), repository()];
    for (const f of [one, two])
      f.write("server/serves.test.ts", f.text(serves));
    const outside = other();
    const runs = [one, two].map((f) =>
      f.start("test.mjs", ["server/serves.test.ts"]),
    );
    for (const f of [one, two]) await f.noted(1, "server");
    runs[0].child.kill("SIGKILL");
    await one.gone();
    await sleep(500);
    assert.ok([outside, ...two.pids()].every(alive));
    runs[1].child.kill("SIGKILL");
    await two.gone();
    assert.ok(alive(outside));
  });

  test("What a test left ends at once with a run that passed", async () => {
    const f = repository();
    const at = (name: string) => JSON.stringify(join(f.top, name));
    // It writes the time until its end.
    const server = `
      const { writeFileSync } = require("node:fs");
      setInterval(() => writeFileSync(${at("last")}, String(Date.now())), 20);
      setTimeout(() => process.exit(), ${life * 1000});`;
    f.write(
      "server/passes.test.ts",
      f.text(`
        import { writeFileSync } from "node:fs";
        start("server", process.execPath, ["-e", ${JSON.stringify(server)}], { detached: true });
        while (!existsSync(${at("last")})) await new Promise((done) => setTimeout(done, 20));
        writeFileSync(${at("end")}, String(Date.now()));`),
    );
    const run = f.start("test.mjs", ["server/passes.test.ts"]);
    assert.equal(await run.ended, 0);
    assert.deepEqual(f.pids("server").filter(alive), []);
    const time = (name: string) =>
      Number(readFileSync(join(f.top, name), "utf8"));
    // Only a command that still runs gets 2 s.
    assert.ok(time("last") - time("end") < 1900);
  });

  test("A named proof has no limit and no place, and ends with its killed run", async () => {
    const f = repository();
    f.write("proofs/ignores.mjs", f.text(ignores));
    const run = f.start("proof.mjs", ["ignores"], {
      DUCKY_RUN_SECONDS: "1",
      // It runs, and belongs to another user.
      DUCKY_CHECK: "1",
    });
    await f.noted(1, "file");
    await sleep(3000);
    assert.ok(f.pids().every(alive));
    assert.deepEqual(globSync(join(f.top, "home/.cache/**/*.sqlite")), []);
    run.child.kill("SIGKILL");
    await f.gone();
  });

  const parents = (pids: number[]) =>
    pids.map((pid) =>
      Number(
        execFileSync("/bin/ps", ["-o", "ppid=", "-p", String(pid)], {
          encoding: "utf8",
        }),
      ),
    );

  // A run of one file, which waits for `go`, with a `ps` that gives what the test wrote.
  async function withList(code = "") {
    const f = repository();
    const at = (name: string) => join(f.top, name);
    f.write(
      "server/waits.test.ts",
      f.text(`${code}
      const end = Date.now() + ${life * 1000};
      while (!existsSync(${JSON.stringify(at("go"))}) && Date.now() < end)
        await new Promise((done) => setTimeout(done, 20));`),
    );
    const list = (rows: (string | number)[][]) =>
      writeFileSync(
        at("list"),
        rows.map((row) => row.join(" ") + "\n").join(""),
      );
    const calls = () =>
      existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").length : 0;
    list([]);
    // The marks are not in this list, so nothing is added by them.
    f.command(
      "ps",
      `printf + >> "${at("calls")}"
[ -e "${at("fail")}" ] && exit 1
[ "$1" = -A ] && cat "${at("list")}"
exit 0
`,
    );
    return {
      ...f,
      list,
      has: (name: string) => writeFileSync(at(name), ""),
      // The guard read the last list.
      async read() {
        const before = calls();
        await until("The guard does not look", () => calls() >= before + 2);
      },
      async begin() {
        const run = f.start("test.mjs", ["server/waits.test.ts"]);
        await f.noted(1, "root");
        const [root] = f.pids("root");
        const [guard] = parents([root]);
        return { run, root, guard, file: f.pids("file")[0] };
      },
    };
  }

  const early = "Wed Dec 30 10:00:00 2026";
  const late = "Wed Dec 30 11:00:00 2026";

  test("A number that another process has now is not of the run", async () => {
    const f = await withList();
    const { run, root, guard, file } = await f.begin();
    const [reused, child, group, zombie, undated] = [1, 2, 3, 4, 5].map(() =>
      other(),
    );
    f.list([
      [root, guard, root, "S", early],
      [file, root, root, "S", early],
      [reused, root, reused, "S", early],
      [zombie, root, zombie, "S", early],
      [guard, root, guard, "S", early],
      [undated, root, undated, "S", "no date"],
    ]);
    await f.read();
    f.list([
      // The first process of the tests ended, and its number is used again.
      [root, 1, root, "S", late],
      [reused, 1, reused, "S", late],
      [child, reused, child, "S", late],
      [group, 1, root, "S", late],
      [zombie, 1, zombie, "Z", early],
      [guard, 1, guard, "S", early],
    ]);
    f.has("go");
    assert.equal(await run.ended, 0);
    assert.doesNotMatch(run.output(), /did not end/);
    assert.ok([reused, child, group, zombie, undated].every(alive));
  });

  test("The group of the tests is theirs, also after its first process ended", async () => {
    const f = await withList();
    const { run, root, guard } = await f.begin();
    const [left, outside] = [other(), other()];
    f.list([[root, guard, root, "S", early]]);
    await f.read();
    // Nobody saw who started them.
    f.list([
      [left, 1, root, "S", early],
      [outside, 1, outside, "S", early],
    ]);
    f.has("go");
    await until("What was left still runs", () => !alive(left));
    f.list([]);
    assert.equal(await run.ended, 0);
    assert.ok(alive(outside));
  });

  test("A process that does not end is counted, and does not block the run", async () => {
    const f = await withList();
    const { run, root, guard } = await f.begin();
    const ended = spawn("true");
    await new Promise((done) => ended.on("exit", done));
    f.list([
      [root, guard, root, "S", early],
      [ended.pid!, root, ended.pid!, "S", early],
    ]);
    await f.read();
    f.list([[ended.pid!, root, ended.pid!, "S", early]]);
    f.has("go");
    assert.equal(await run.ended, 0);
    assert.match(run.output(), /^Full run: 1 processes did not end\.$/m);
  });

  test("Without an answer from ps, only the group of the tests is stopped", async () => {
    const f = await withList(
      `process.on("SIGTERM", () => {});
       start("server", "sleep", ["${life}"], { detached: true });`,
    );
    f.has("fail");
    const { run, root, file } = await f.begin();
    await f.noted(1, "server");
    const outside = other();
    run.child.kill("SIGKILL");
    await until("The tests run", () => ![root, file].some(alive), 10);
    const [server] = f.pids("server");
    assert.ok([server, outside].every(alive));
    process.kill(server, "SIGKILL");
  });

  test("Without an answer from ps, nothing is stopped after the tests ended", async () => {
    const f = await withList(`start("server", "sleep", ["${life}"]);`);
    f.has("fail");
    const { run } = await f.begin();
    await f.noted(1, "server");
    f.has("go");
    assert.equal(await run.ended, 0);
    const [server] = f.pids("server");
    assert.ok(alive(server));
    process.kill(server, "SIGKILL");
  });

  // Runs this code under a guard, without the scripts of the tests.
  function direct(
    code: string,
    seconds = 0,
    hold = "",
    prepare = (_: ReturnType<typeof repository>) => {},
  ) {
    const f = repository();
    prepare(f);
    f.write("scripts/command.mjs", f.text(code));
    f.write(
      "scripts/direct.mjs",
      `import { execFileSync } from "node:child_process";
     import { appendFileSync } from "node:fs";
     import { guarded } from "./guarded.mjs";
     let guard;
     const { end } = await guarded({
       command: process.execPath,
       args: ["scripts/command.mjs"],
       env: process.env,
       seconds: ${seconds},
       hold: async (pid) => {
         const again = guard !== undefined;
         guard ??= pid;
         if (!again) appendFileSync(${JSON.stringify(join(f.top, "pids"))}, "guard " + pid + "\\n");
         ${hold}
       },
     });
     console.log("End: " + end);`,
    );
    return { ...f, run: f.start("direct.mjs") };
  }

  test("A command gets time to end, but not without an end", async () => {
    const polite = direct(
      `process.on("SIGTERM", () => setTimeout(() => { console.log("Cleaned"); process.exit(); }, 500));
     stay();`,
      1,
    );
    assert.equal(await polite.run.ended, 124);
    assert.match(
      polite.run.output(),
      /^Cleaned\nFull run: stopped after 1 seconds, with everything that it started\.\nEnd: late$/m,
    );
    const deaf = direct(ignores, 1);
    await deaf.run.until("End: late");
    assert.doesNotMatch(deaf.run.output(), /did not end/);
    await deaf.gone();
    assert.equal(await deaf.run.ended, 124);
  });

  test("A command that the list does not have still gets its time, and an end", async () => {
    const quiet = (f: ReturnType<typeof repository>) =>
      f.command("ps", "exit 0");
    const polite = direct(
      `process.on("SIGTERM", () => setTimeout(() => { console.log("Cleaned"); process.exit(); }, 1000));
       stay();`,
      2,
      "",
      quiet,
    );
    const deaf = direct(ignores, 2, "", quiet);
    assert.equal(await polite.run.ended, 124);
    assert.match(polite.run.output(), /^Cleaned\nFull run: stopped/m);
    await deaf.run.until("End: late");
    // Nothing proved that it was of the run.
    const [file] = deaf.pids("file");
    assert.ok(alive(file));
    process.kill(file, "SIGKILL");
    assert.equal(await deaf.run.ended, 124);
  });

  test("A guard without a runner ends, also when it cannot stop the tests", async () => {
    const f = direct(ignores, 0, "", (f) => f.command("ps", "exit 0"));
    await f.noted(1, "file");
    const [guard] = f.pids("guard");
    f.run.child.kill("SIGKILL");
    await until("The guard runs", () => !alive(guard), 15);
    const [file] = f.pids("file");
    assert.ok(alive(file));
    process.kill(file, "SIGKILL");
  });

  test("A computer that sleeps does not use the limit", async () => {
    const f = direct("stay();", 9);
    await f.noted(1, "file");
    const [guard] = f.pids("guard");
    process.kill(guard, "SIGSTOP");
    await sleep(9000);
    process.kill(guard, "SIGCONT");
    await sleep(1500);
    assert.ok(f.pids().every(alive));
    f.run.child.kill("SIGINT");
    assert.equal(await f.run.ended, 130);
    assert.match(f.run.output(), /^End: stopped$/m);
  });

  test("The first signal gives the exit code", async () => {
    const f = direct(ignores);
    await f.noted(1, "file");
    f.run.child.kill("SIGINT");
    await sleep(500);
    f.run.child.kill("SIGTERM");
    assert.equal(await f.run.ended, 130);
    await f.gone();
  });

  test("A run that is stopped or killed before its start starts nothing", async () => {
    const wait = `await new Promise((done) => setTimeout(done, 500));`;
    for (const [signal, code] of [
      ["SIGTERM", 143],
      ["SIGKILL", null],
    ]) {
      const f = direct(
        "",
        0,
        `process.kill(process.pid, "${signal}"); ${wait}`,
      );
      assert.equal(await f.run.ended, code);
      assert.equal(f.run.output(), code ? "End: stopped\n" : "");
      await f.gone();
      assert.deepEqual(f.pids("file"), []);
    }
  });

  test("The guard stays until its run has the place in the queue again", async () => {
    const f = direct(
      "",
      0,
      `if (again) {
         Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
         console.log("Guard: " + execFileSync("ps", ["-o", "stat=", "-p", String(guard)]));
       }`,
    );
    assert.equal(await f.run.ended, 0);
    // Not a zombie, which has already ended.
    assert.match(f.run.output(), /^Guard: [^Z\s]/m);
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    test(`A guard that gets ${signal} stops everything`, async () => {
      const f = direct(serves);
      await f.noted(1, "server");
      process.kill(f.pids("guard")[0], signal);
      assert.equal(await f.run.ended, 143);
      await f.gone();
    });

  test("A run whose guard was killed says that some tests can still run", async () => {
    const f = direct("stay();");
    await f.noted(1, "file");
    process.kill(f.pids("guard")[0], "SIGKILL");
    await f.run.until("End: lost");
    // It still has the output of the run.
    process.kill(f.pids("file")[0], "SIGKILL");
    assert.equal(await f.run.ended, 1);
    assert.match(
      f.run.output(),
      /^Full run: lost its guard, so some tests can/m,
    );
  });
});
