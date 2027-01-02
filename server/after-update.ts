// Does once what the script of an update could not do, because it is older than this version. It
// waits until this script is done.
import { linked, lockReleases, readProgress } from "./storage/release.ts";

export function afterUpdate({
  every,
  folder,
  work,
}: {
  every: number;
  folder: string;
  work(): Promise<void>;
}) {
  let timer: NodeJS.Timeout | undefined;

  function isDone() {
    const last = readProgress(folder);
    return last?.step === "done" && last.commit === linked(folder, "current");
  }

  async function run() {
    // The next release waits, and a script that runs has it until its end.
    const lock = lockReleases(folder);
    if (!lock) return false;
    try {
      // Another version can have begun meanwhile.
      if (!isDone()) return false;
      await work();
      return true;
    } finally {
      lock.close();
    }
  }

  const look = () =>
    (timer = setTimeout(async () => {
      const over = isDone() && (await run().catch(() => false));
      if (!over) look();
    }, every).unref());
  look();
  return { close: () => clearTimeout(timer) };
}
