// One connection of Ducky on a computer that joined. It does what SSH does for the others: it
// starts the helper, and passes what both say.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { createInterface } from "node:readline";
import { python } from "../server/computers/ssh.ts";
import { joinedNow } from "../server/computers/way.ts";
import { type Checked } from "../server/relay/index.ts";
import { type Log } from "./joined-files.ts";

// What a shell gives for a program that is not there.
const notFound = 127;

export function serveJoined(
  { stream }: Pick<Checked, "stream">,
  {
    log,
    env = process.env,
    // How long the helper has to end its commands.
    patience = 5_000,
  }: { log: Pick<Log, "started">; env?: NodeJS.ProcessEnv; patience?: number },
) {
  let helper: ChildProcessWithoutNullStreams | undefined;
  let isOver = false;
  const { promise: ended, resolve } = Promise.withResolvers<void>();

  const say = (line: object) => {
    if (stream.writable) stream.write(JSON.stringify(line) + "\n");
  };

  function finish(code: number | null) {
    if (isOver) return;
    isOver = true;
    if (stream.writable) stream.write("\n");
    // The helper can have ended in the middle of a line.
    say({ exit: code });
    stream.end();
    resolve();
  }

  function start() {
    const child = spawn(python[0], python.slice(1), {
      cwd: env.HOME || homedir(),
      env: {
        ...env,
        // A service has none, and the helper asks it for the PATH of a terminal.
        SHELL: userInfo().shell || env.SHELL,
        DUCKY_LOGS: "1",
      },
      stdio: "pipe",
    });
    child.on("error", () => finish(notFound));
    child.on("close", (code) => finish(code));
    child.stdin.on("error", () => {});
    child.stdout.pipe(stream, { end: false });
    // Nothing else of it is kept, because a failure can name a private path.
    createInterface({ input: child.stderr }).on("line", (line) => {
      const [, name] = /^ran (.{1,100})$/.exec(line) ?? [];
      if (name) log.started(name.replace(/\p{Cc}/gu, "?"));
    });
    return child;
  }

  // Ducky writes nothing to a computer that is off, so nothing starts for it.
  stream.on("data", (part: Buffer) => {
    if (isOver) return;
    helper ??= start();
    if (helper.stdin.write(part)) return;
    stream.pause();
    helper.stdin.once("drain", () => stream.resume());
  });
  // The helper finishes what it does, then ends by itself.
  const leave = () => {
    if (!helper) return finish(0);
    // Else it would wait for a reader that is gone.
    helper.stdout.unpipe(stream);
    helper.stdout.resume();
    helper.stdin.end();
  };
  stream.once("end", leave).once("close", leave);
  say({ joined: joinedNow });

  return {
    ended,
    // Ends its commands too.
    async stop() {
      if (!helper) finish(0);
      helper?.kill("SIGTERM");
      const limit = setTimeout(() => helper?.kill("SIGKILL"), patience);
      await ended;
      clearTimeout(limit);
    },
  };
}
