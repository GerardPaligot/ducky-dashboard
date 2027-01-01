import "../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { actionHeader, callerHeader, readCaller } from "../shared/caller.ts";
import { folder } from "../testing/folder.ts";

// The real command reads the real processes. This test can run inside an agent, whose ID is
// there too.

const skip =
  process.platform !== "linux" && "a Mac hides the variables of /bin/sh";

test(
  "The command finds the agent in the programs that started it",
  { skip },
  async (t) => {
    const seen: (string | string[] | undefined)[][] = [];
    const server = createServer((req, res) => {
      const { headers } = req;
      seen.push(
        [callerHeader, actionHeader].map((h) => headers[h.toLowerCase()]),
      );
      res.writeHead(403).end('{"error":"Not here."}');
    }).listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const address = `DUCKY_ADDRESS=http://127.0.0.1:${port}`;
    const top = folder("signs");
    const command = `"${process.execPath}" --import tsx command/index.ts pair run`;
    const starts = async (name: string, line: string) => {
      const [outer, inner] = ["outer", "inner"].map((part) =>
        join(top, `${name}-${part}.sh`),
      );
      // The last line keeps each shell there, in the place of the program.
      writeFileSync(inner, `${line}\nexit $?\n`);
      writeFileSync(outer, `sh "${inner}"\nexit $?\n`);
      const script = spawn("sh", [outer], {
        env: { PATH: process.env.PATH, PASEO_AGENT_ID: "invented-" + name },
      });
      let said = "";
      for (const stream of [script.stdout, script.stderr])
        stream.on("data", (part) => (said += part));
      const [code] = await once(script, "close");
      assert.deepEqual([code, said], [1, "Not here.\n"]);
    };
    await Promise.all([
      starts("kept", `${address} ${command}`),
      starts("removed", `env -u PASEO_AGENT_ID ${address} ${command}`),
      starts("empty", `env -i ${address} ${command}`),
      starts("false", `PASEO_AGENT_ID=another ${address} ${command}`),
    ]);
    const ids = seen.flatMap(([caller, action]) => {
      assert.equal(action, "pair");
      return readCaller(caller)!.agents.map(({ id }) => id);
    });
    for (const name of ["kept", "removed", "empty", "false"])
      assert.ok(ids.includes("invented-" + name), name);
    assert.ok(ids.includes("another"));
  },
);
