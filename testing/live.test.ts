import "./setup.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { accessSync, constants } from "node:fs";
import { connect } from "node:net";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { doorsOf } from "../command/doors.ts";

const skip = process.platform !== "darwin" && "The live Ducky is on macOS";

// Each call would change nothing if it worked.
test(
  "Nothing that a test starts can reach the live Ducky",
  { skip },
  async () => {
    const start = (command: string, detached: boolean) =>
      spawnSync("/bin/sh", ["-c", command], {
        // As when a false launchctl is gone.
        env: { PATH: "/usr/bin:/bin" },
        encoding: "utf8",
        detached,
      } as object);
    for (const command of ["launchctl version", "/bin/launchctl version"])
      for (const detached of [false, true])
        assert.notEqual(start(command, detached).status, 0);
    const { homedir } = userInfo();
    assert.throws(
      () => accessSync(join(homedir, "Library/LaunchAgents"), constants.W_OK),
      { code: "EPERM" },
    );
    // Its sockets are beside its database.
    for (const path of Object.values(doorsOf(undefined, homedir))) {
      const [error] = await once(connect(path), "error").catch((e) => [e]);
      assert.equal(error.code, "EPERM");
    }
    for (const port of [4179, 4180])
      await assert.rejects(
        fetch(`http://127.0.0.1:${port}/`),
        (error: Error) =>
          (error.cause as NodeJS.ErrnoException).code === "EPERM",
      );
  },
);
