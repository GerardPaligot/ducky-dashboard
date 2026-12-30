import { execFile } from "node:child_process";

// How a program starts, on this Mac or on another computer. It never goes through a shell.

export interface Command {
  argv: [string, ...string[]];
  cwd?: string;
  // Variables that are added to those of the computer.
  set?: Record<string, string>;
  // Variables of the computer that the program does not get.
  unset?: string[];
  // Without the variables of Git, which can name a program or another repository.
  plain?: boolean;
  stdin?: string;
  timeout?: number;
  // How many bytes the output can have.
  most?: number;
  signal?: AbortSignal;
}

// A failure has `code`, `killed`, `signal`, `stdout` and `stderr`, as one of `execFile`.
export type Run = (
  command: Command,
) => Promise<{ stdout: string; stderr: string }>;

// The tests count the processes with the trace.
const withoutGit = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("GIT_") || name.startsWith("GIT_TRACE2"),
    ),
  );

export const runHere: Run = ({
  argv,
  cwd,
  set,
  unset = [],
  plain,
  stdin,
  ...limits
}) =>
  new Promise((resolve, reject) => {
    const [program, ...args] = argv;
    const env = { ...(plain ? withoutGit() : process.env), ...set };
    for (const name of unset) delete env[name];
    const child = execFile(
      program,
      args,
      {
        ...{ cwd, encoding: "utf8", signal: limits.signal },
        ...{ timeout: limits.timeout, maxBuffer: limits.most ?? Infinity },
        env,
      },
      (error, stdout, stderr) =>
        error
          ? reject(Object.assign(error, { stdout, stderr }))
          : resolve({ stdout, stderr }),
    );
    // A program can end before it reads everything. Its exit code tells why.
    child.stdin?.on("error", () => {});
    child.stdin?.end(stdin);
  });
