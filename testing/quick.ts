import childProcess from "node:child_process";
import dgram from "node:dgram";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { DatabaseSync } from "node:sqlite";
import timers from "node:timers";
import waits from "node:timers/promises";
import { promisify } from "node:util";

// A quick test gives data to a function and looks at its answer. See "Quick tests and
// service tests" in .agents/docs/quality.md.
export const isQuick = (file: string) =>
  file.startsWith("shared/") || file.endsWith(".quick.test.ts");

// These start esbuild and the timers of the test runner. Only the direct caller counts,
// because the runner is at the bottom of every stack.
const own = /node_modules\/(tsx|esbuild)\/|node:internal\/test_runner\//;

// The file fails when it does more than that, also when the code hides the error.
export function keepQuick(file: string) {
  const refused = new Set<string>();
  process.on("exit", () => {
    if (!refused.size) return;
    process.exitCode = 1;
    console.error(
      [...refused, 'Read "Quick tests" in .agents/docs/quality.md.'].join("\n"),
    );
  });

  function refuse(what: string, where: object, names: (string | symbol)[]) {
    const all = where as Record<
      string | symbol,
      (...args: unknown[]) => unknown
    >;
    const guarded = (start: (typeof all)[string]) => {
      const instead = function (this: unknown, ...args: unknown[]) {
        const at: { stack?: string } = {};
        Error.captureStackTrace(at, instead);
        if (own.test(at.stack?.split("\n")[1] ?? ""))
          return start.apply(this, args);
        const message = `${file} is a quick test, and it ${what}.`;
        refused.add(message);
        throw Error(message);
      };
      // Node keeps more on some of them, such as what `promisify` gives for `execFile`. It
      // reaches the real one, so it is refused too.
      const more: PropertyDescriptorMap & Record<symbol, PropertyDescriptor> =
        Object.getOwnPropertyDescriptors(start);
      const promised = (start as { [promisify.custom]?: typeof start })[
        promisify.custom
      ];
      if (promised) more[promisify.custom] = { value: guarded(promised) };
      return Object.defineProperties(instead, more);
    };
    for (const name of names) all[name] = guarded(all[name]);
  }

  // Another class would not reach the imports that exist. So a database that is made and
  // never used is not seen.
  refuse(
    "opens a database",
    DatabaseSync.prototype,
    Reflect.ownKeys(DatabaseSync.prototype).filter(
      (name) => name !== "constructor",
    ),
  );
  refuse("starts a program", childProcess, [
    ...["spawn", "spawnSync", "exec", "execSync"],
    ...["execFile", "execFileSync", "fork"],
  ]);
  refuse("starts a service", net.Server.prototype, ["listen"]);
  refuse("starts a service", net.Socket.prototype, ["connect"]);
  refuse("starts a service", dgram.Socket.prototype, ["bind"]);
  for (const where of [globalThis, timers, waits])
    refuse("waits", where, ["setTimeout", "setInterval"]);
  refuse("waits", Object.getPrototypeOf(waits.scheduler), ["wait"]);
  refuse("waits", Atomics, ["wait", "waitAsync"]);
  refuse("waits", AbortSignal, ["timeout"]);
  syncBuiltinESMExports();
}
