import { client } from "./client.ts";
import { useDucky } from "./ducky.ts";

// Reads the projects again after their list changed.
export function useSaved() {
  const { refresh } = useDucky();
  return async () => {
    await client.cancelQueries({ queryKey: ["snapshot"] });
    await refresh();
    client.removeQueries({ queryKey: ["project"] });
  };
}
