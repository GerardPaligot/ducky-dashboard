import { useIsMutating, useMutation } from "@tanstack/react-query";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";

const mutationKey = ["kept"];

// Marks one result of a task, or none.
export function useKeep(taskId: string) {
  const { refresh } = useDucky();
  const { mutate, error } = useMutation({
    mutationKey,
    mutationFn: (agentId: string | null) =>
      send("/api/kept", { taskId, agentId }),
    // The button waits for the new mark.
    onSettled: refresh,
  });
  return { mutate, error, isPending: useIsMutating({ mutationKey }) > 0 };
}
