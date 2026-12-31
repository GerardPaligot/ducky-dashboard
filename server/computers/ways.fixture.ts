import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { type TestContext } from "node:test";
import { openLog, filesIn } from "../../command/joined-files.ts";
import { serveJoined } from "../../command/joined-serve.ts";
import { folder } from "../../testing/folder.ts";
import { openWorld } from "../relay/dishonest.fixture.ts";
import { type Times } from "../relay/times.ts";
import { openJoined } from "./joined.ts";
import { type Child } from "./ssh.ts";
import { bySsh, type Way } from "./way.ts";
import { startHere } from "./helper.fixture.ts";

// The two ways to the same account: a process in place of SSH, and a real relay with the real
// service at its end. Both use the real helper with the Python of this computer.

const python = execFileSync("/bin/sh", ["-c", "command -v python3"], {
  encoding: "utf8",
}).trim();

// A Python that notes each start, so that a test sees that none began.
export function countedPython() {
  const bin = realpathSync(folder("bin"));
  const starts = join(bin, "starts");
  const file = join(bin, "python3");
  writeFileSync(
    file,
    `#!/bin/sh\necho one >> ${starts}\nexec ${python} "$@"\n`,
  );
  chmodSync(file, 0o700);
  return {
    path: bin + ":" + process.env.PATH,
    starts: () =>
      existsSync(starts)
        ? readFileSync(starts, "utf8").split("\n").length - 1
        : 0,
  };
}

// A busy computer must not lose its connection.
const calm: Partial<Times> = {
  ...{ beat: 500, look: 200, silent: 8_000, goodbye: 1_000 },
  waits: [20, 40, 80, 160],
};

export async function relayed(t: TestContext, home: string) {
  const world = await openWorld(t, { times: calm });
  const { path, starts } = countedPython();
  const saved = await world.pair("Studio", "run");
  const joined = openJoined(world.ducky());
  t.after(joined.close);
  const there = world.stay(saved);
  const files = filesIn(home);
  mkdirSync(files.folder, { recursive: true, mode: 0o700 });
  const log = openLog(files);
  const served: ReturnType<typeof serveJoined>[] = [];
  const env = { ...process.env, PATH: path, HOME: home, SHELL: "/bin/sh" };
  const serve = (connection: Parameters<typeof serveJoined>[0]) =>
    void served.push(serveJoined(connection, { log, env }));
  // Those that called before this line.
  there.connections.forEach(serve);
  const follow = () =>
    void there.next().then((connection) => {
      follow();
      serve(connection);
    });
  follow();
  t.after(() => Promise.all(served.map((one) => one.stop())));
  return { ...{ files, joined, saved, served, starts, there, world } };
}

// As the client of SSH, whose end is not the one of the helper.
function clientOf(home: string): Child {
  const helper = startHere(home);
  const { stderr, stdin, stdout } = helper;
  const client = new EventEmitter();
  const { promise, resolve } = Promise.withResolvers<number | null>();
  helper.once("close", resolve);
  void promise.then((code) => client.emit("close", code));
  return Object.assign(client, {
    ...{ stderr, stdin, stdout },
    kill() {
      stdin.destroy();
      stdout.destroy();
      resolve(null);
      return true;
    },
  }) as unknown as Child;
}

export const ways = ["SSH", "Relay"] as const;

export async function wayTo(
  t: TestContext,
  name: (typeof ways)[number],
  home: string,
): Promise<Way> {
  if (name === "SSH") return bySsh("linux", () => clientOf(home));
  const { joined, saved } = await relayed(t, home);
  return joined.way(saved.id);
}

// The same way, whose next question can get lost before the other side hears it.
export function lossy(way: Way) {
  const now = { drops: false, cut: () => {} };
  const open: Way["open"] = () => {
    const child = way.open();
    now.cut = () => void child.kill();
    const { stdin } = child;
    const write = stdin.write.bind(stdin) as (part: unknown) => boolean;
    stdin.write = ((part: unknown) =>
      now.drops || write(part)) as typeof stdin.write;
    return child;
  };
  return { now, way: { ...way, open } };
}
