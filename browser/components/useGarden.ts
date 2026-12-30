import { useQuery } from "@tanstack/react-query";
import { openWork, type GardenRequest } from "../../shared/schema/garden.ts";
import { read } from "../lib/connection.ts";
import { gardenNotice, gardenOf, withGarden } from "../lib/garden.ts";
import { useChange } from "./useChange.ts";

export type GardenChange = ReturnType<typeof useGarden>;

// What the Gardener found in a project, and how the owner decides.
export function useGarden(projectId: string) {
  const { now, ...change } = useChange<GardenRequest>(projectId, {
    ...{ path: "garden", apply: withGarden, notice: gardenNotice },
    isChoice: ({ type }) => type === "starts",
    starts: ({ type }) => type === "look",
  });
  return { ...gardenOf(projectId, now), ...change };
}

// The open work of a project, with the files that it changes.
export function useOpenWork(projectId: string) {
  const { data, error, refetch } = useQuery({
    queryKey: ["open work", projectId],
    retry: false,
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      read(
        "/api/garden?" + new URLSearchParams({ project: projectId }),
        openWork,
        { signal, failure: "Ducky could not read the open work." },
      ),
  });
  return { open: data, unread: error?.message, again: () => void refetch() };
}
