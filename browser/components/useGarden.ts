import { useMutation, useMutationState, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { openWork, type GardenRequest } from "../../shared/schema/garden.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client } from "../lib/client.ts";
import { read, Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { gardenNotice, gardenOf, withGarden } from "../lib/garden.ts";
import { useGone } from "../lib/gone.ts";

const silent =
  "Ducky gave no answer. Look at what the page shows before you try again.";

const reasonOf = (error: Error) =>
  error instanceof Refused ? error.message : silent;

export type GardenChange = ReturnType<typeof useGarden>;

// Each one counts, and the others happen once.
const isChoice = ({ type }: GardenRequest) => type === "starts";

type Change = { request: GardenRequest; saved?: () => void };

// What the Gardener found in a project, and how the owner decides. The key holds no dialog,
// because an agent can take long to start.
export function useGarden(projectId: string) {
  const { data, notify, refresh, report } = useDucky();
  const gone = useGone();
  const mutationKey = ["garden", projectId];
  const [failed, setFailed] = useState<{
    request: GardenRequest;
    reason: string;
  }>();
  const { mutate } = useMutation({
    mutationKey,
    scope: { id: "garden " + projectId },
    async mutationFn({ request }: Change) {
      await send("/api/garden", request, "Nothing was changed.");
      // A refresh can take seconds, and the page must not show the old state meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) => old && withGarden(old, request),
      );
      if (request.type === "look") await refresh();
    },
    onSuccess(_, { request, saved }) {
      saved?.();
      report(gardenNotice(request));
    },
    onError(error, { request }) {
      if (gone.current) notify(reasonOf(error), true);
      else setFailed({ request, reason: reasonOf(error) });
    },
    onSettled: () => void refresh(),
  });
  const sending = useMutationState({
    filters: { mutationKey, status: "pending" },
    select: ({ state }) => (state.variables as Change).request,
  });
  // With the choices that are being saved, so that a control shows them at once.
  const now = sending.filter(isChoice).reduce(withGarden, data);
  return {
    ...gardenOf(projectId, now),
    busy: sending.length > 0,
    failed,
    act(request: GardenRequest, saved?: () => void) {
      // Two clicks can come before the page knows that it is busy.
      if (!isChoice(request) && client.isMutating({ mutationKey })) return;
      setFailed(undefined);
      mutate({ request, saved });
    },
  };
}

// The open work of a project, with the files that it changes.
export function useOpenWork(projectId: string) {
  const { data, error } = useQuery({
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
  return { open: data, unread: error?.message };
}
