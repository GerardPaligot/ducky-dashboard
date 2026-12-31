import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

export type Values = Record<string, string>;

export interface Variables {
  read(): Promise<Values>;
  // Asks the shell once more. True only if a value changed.
  again(): Promise<boolean>;
}

type Options = {
  // Only the variables whose name begins with this. No other one is kept.
  prefix: string;
  // With this one, the shell is not asked.
  token: string;
  // The variables of this process.
  env: NodeJS.ProcessEnv;
  // The login shell of the owner.
  shell: string | null;
  note: (text: string) => void;
  // For the tests, so that none of them waits.
  limits?: { time?: number; output?: number; pause?: number };
};

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

// The variables of one service, which neither launchd nor systemd gives to a service. They stay
// in this memory: no error, log or other command gets them.
export function createVariables({
  prefix,
  token,
  env,
  shell,
  note,
  limits: { time = 10_000, output = 1_048_576, pause = 60_000 } = {},
}: Options): Variables {
  const own: Values = {};
  for (const [name, value] of Object.entries(env))
    if (name.startsWith(prefix)) {
      if (value !== undefined) own[name] = value;
      // No other command inherits it.
      delete env[name];
    }
  const isGiven = !!own[token]?.trim();

  function ask(program: string): Promise<Values | undefined> {
    const mark = randomUUID();
    // A profile can print anything, so only the text between the marks counts. The script has
    // no whole mark, because a shell can also print its command.
    const script = `const mark = "${mark.slice(0, 18)}" + "${mark.slice(18)}"; const all = Object.entries(process.env).filter(([name]) => name.startsWith(${JSON.stringify(prefix)})); process.stdout.write(mark + JSON.stringify(Object.fromEntries(all)) + mark)`;
    const command = `${quoted(process.execPath)} -e ${quoted(script)}`;
    return new Promise((resolve) => {
      const child = spawn(program, ["-i", "-l", "-c", command], {
        detached: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      let text = "";
      let size = 0;
      const end = (found?: Values) => {
        clearTimeout(timer);
        child.stdout.destroy();
        // A profile can leave a program that would live on.
        if (child.pid)
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            // The group is gone.
          }
        resolve(found);
      };
      const timer = setTimeout(end, time);
      child.on("error", () => end());
      child.on("close", () => end());
      child.stdout.setEncoding("utf8").on("data", (part: string) => {
        size += Buffer.byteLength(part);
        if (size > output) return end();
        text += part;
        const [, found, ...rest] = text.split(mark);
        if (!rest.length) return;
        try {
          end(JSON.parse(found) as Values);
        } catch {
          end();
        }
      });
    });
  }

  let given: Values = {};
  let asking: Promise<void> | undefined;
  let askedAt: number | undefined;
  const fromShell = () =>
    (asking ??= (async () => {
      askedAt = Date.now();
      const found = shell ? await ask(shell).catch(() => undefined) : undefined;
      if (!found) note("The login shell did not give its variables");
      given = found ?? {};
    })());
  const all = () => ({ ...given, ...own });

  async function read() {
    if (!isGiven) await fromShell();
    return all();
  }
  let retrying: Promise<boolean> | undefined;
  async function retry() {
    const before = JSON.stringify(Object.entries(await read()).sort());
    if (askedAt !== undefined && Date.now() - askedAt < pause) return false;
    asking = undefined;
    await fromShell();
    return JSON.stringify(Object.entries(all()).sort()) !== before;
  }
  return {
    read,
    again: () => (retrying ??= retry().finally(() => (retrying = undefined))),
  };
}
