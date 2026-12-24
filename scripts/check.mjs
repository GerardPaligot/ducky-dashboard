// Runs every check at once. Prints one line for each, and output only for failures.
import { execFile } from "node:child_process";
import { globSync } from "node:fs";

const tests = globSync("{browser,deploy,server,shared}/**/*.test.ts");
const checks = {
  format: ["npx", "prettier", "--check", "."],
  types: ["npx", "tsc", "--noEmit"],
  tests: ["node", "--import", "tsx", "--test", "--test-reporter=dot", ...tests],
  build: ["npx", "vite", "build", "--logLevel", "error"],
};
await Promise.all(
  Object.entries(checks).map(
    ([name, [command, ...args]]) =>
      new Promise((resolve) => {
        execFile(command, args, (error, stdout, stderr) => {
          console.log((error ? "FAIL " : "ok   ") + name);
          if (error) {
            process.exitCode = 1;
            console.log((stdout + stderr).trim().slice(-6000));
          }
          resolve();
        });
      }),
  ),
);
