import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

// Git answers a question about a repository once, until another command can change
// the answer. Import this before the server, which takes `execFile` when it loads.

const questions =
  /^(worktree list|rev-parse|remote get-url|for-each-ref|ls-tree|merge-base|rev-list|symbolic-ref( --quiet| --short)* [^-\s]\S*$)( |$)/;
// The files change without Git, so these are always asked.
const aboutFiles = /^(status|diff|ls-files|check-ignore)( |$)/;

const command = (args: string[]) =>
  args.join(" ").replace(/^((-c \S+|--no-optional-locks) )+/, "");

type Answer = Promise<{ stdout: string; stderr: string }>;
const answers = new Map<string, Answer>();

export const forget = () => answers.clear();

export const canChange = (args: string[]) =>
  !questions.test(command(args)) && !aboutFiles.test(command(args));

const execute = promisify(childProcess.execFile);

function answer(file: string, args: string[], options: object): Answer {
  const ask = () => execute(file, args, { encoding: "utf8", ...options });
  if (file !== "git" || aboutFiles.test(command(args))) return ask();
  if (canChange(args)) {
    forget();
    // A question that was asked meanwhile can have an old answer.
    return ask().finally(forget);
  }
  const key = JSON.stringify([args, options]);
  const known = answers.get(key);
  if (known) return known;
  const asked = ask();
  answers.set(key, asked);
  asked.catch(() => {
    if (answers.get(key) === asked) answers.delete(key);
  });
  return asked;
}

const replaced = () => {
  throw Error("The tests replace only the promise of execFile.");
};
childProcess.execFile = Object.assign(replaced, {
  [promisify.custom]: answer,
}) as unknown as typeof childProcess.execFile;
syncBuiltinESMExports();
