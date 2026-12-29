import { services } from "../../services/index.ts";
import { type AllLimits } from "./limits.ts";
import { isAnswer, type FailureLog } from "./problems.ts";
import { type Read } from "./run.ts";

// Logs the commands that fail, and holds the ones of a service while its limit lasts.
export function guard(run: Read, log: FailureLog, limits: AllLimits): Read {
  const readers = new Map(
    [...limits.all].map(([folder, own]) => [folder, own.through(run)]),
  );
  return async (command, args) => {
    const service = services.find((s) => s.runs(command));
    if (!service) return run(command, args);
    const { folder, name } = service;
    limits.all.get(folder)?.check(args);
    const key = args.join("\0");
    const start = Date.now();
    try {
      const answer = await (readers.get(folder) ?? run)(command, args);
      log.worked(name, key);
      return answer;
    } catch (error) {
      if (isAnswer(name, error)) log.worked(name, key);
      else log.failed(name, key, error, Date.now() - start);
      throw error;
    }
  };
}
