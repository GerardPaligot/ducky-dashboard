// Runs every check at once. Prints one line for each, and output only for failures.
import { execFile } from "node:child_process";

const checks = ["format", "types", "test", "build"];
await Promise.all(
  checks.map(
    (name) =>
      new Promise((resolve) => {
        execFile("npm", ["run", "--silent", name], (error, stdout, stderr) => {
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



const  badly=1
