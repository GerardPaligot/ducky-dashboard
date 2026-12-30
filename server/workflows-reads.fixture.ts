// What a test of the workflows reads from a running Ducky.
import { withPaths } from "../shared/history.ts";
import { type History } from "../shared/schema/history.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";

type Ducky = {
  read(): Promise<Snapshot>;
  get(path: string): Promise<{ body: unknown }>;
};

// As the page reads it.
export const pageOf = async (origin: string): Promise<Snapshot> =>
  withPaths(await (await fetch(origin + "/api/snapshot")).json());

export const historyOf = async (ducky: Ducky, of: string): Promise<History> =>
  (await ducky.get("history?of=" + of)).body as History;

// The overview has only what it shows without a click. The history has it all.
export async function wholeRun(ducky: Ducky, id?: string) {
  const { runs } = (await ducky.read()).workflows!;
  const shown = id ? runs.find((r) => r.id === id) : runs[0];
  const of = id ?? shown?.id;
  if (!of) return shown!;
  const whole = (await historyOf(ducky, of)).runs.find((r) => r.id === of);
  return whole ?? shown!;
}
