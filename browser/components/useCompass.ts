import {
  keepPreviousData,
  useMutation,
  useMutationState,
  useQuery,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  compassView,
  type CompassFields,
  type CompassRequest,
} from "../../shared/schema/compass.ts";
import { client } from "../lib/client.ts";
import { compassNotice } from "../../shared/state/compass.ts";
import { read, Refused, send, stored } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";

const silent =
  "Ducky gave no answer. Look at what the page shows before you try again.";

const reasonOf = (error: Error) =>
  error instanceof Refused ? error.message : silent;

type Change = { request: CompassRequest; saved?: () => void };

export type CompassChange = ReturnType<typeof useCompass>;

// The principles and the goals of a project, and how the owner changes them.
export function useCompass(projectId: string) {
  const { data, notify, refresh, report } = useDucky();
  const gone = useGone();
  const key = ["compass", projectId];
  const head = data.compass?.find((c) => c.projectId === projectId);
  const view = useQuery({
    // An agent that answers changes the snapshot first.
    queryKey: [...key, JSON.stringify(head)],
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/compass?" + new URLSearchParams({ project: projectId }),
        compassView,
        {
          signal,
          failure: "Ducky could not read the principles of this project.",
        },
      ),
  });
  const mutationKey = ["change compass", projectId];
  const [failed, setFailed] = useState<{
    request: CompassRequest;
    reason: string;
  }>();
  const { mutate } = useMutation({
    mutationKey,
    // One after the other, so that a quick second choice is not lost.
    scope: { id: "compass " + projectId },
    async mutationFn({ request }: Change) {
      await send("/api/compass", request, "Nothing was changed.");
      await client.invalidateQueries({ queryKey: key });
    },
    onSuccess(_, { request, saved }) {
      saved?.();
      report(compassNotice(request));
    },
    onError(error, { request }) {
      if (gone.current) notify(reasonOf(error), true);
      else setFailed({ request, reason: reasonOf(error) });
    },
    onSettled: () => void refresh(),
  });
  const busy =
    useMutationState({ filters: { mutationKey, status: "pending" } }).length >
    0;
  return {
    ...{ busy, failed, head },
    view: view.data,
    unread: view.error?.message,
    again: () => void view.refetch(),
    act(request: CompassRequest, saved?: () => void) {
      const isQuick = request.type === "decide" || request.type === "order";
      // Two clicks can come before the page knows that it is busy.
      if (!isQuick && client.isMutating({ mutationKey })) return;
      setFailed(undefined);
      mutate({ request, saved });
    },
  };
}

type Own = Record<string, CompassFields>;

// What the owner wrote and did not save, by the ID of the line or the question. This tab of
// the browser keeps it, so a closed dialog or a reload does not lose it.
export function useOwnWords(proposalId: string) {
  const name = stored("compass." + proposalId);
  const [own, setOwn] = useState<Own>(() =>
    JSON.parse(sessionStorage.getItem(name) ?? "{}"),
  );
  useEffect(
    () => sessionStorage.setItem(name, JSON.stringify(own)),
    [name, own],
  );
  return {
    of: (id: string): CompassFields | undefined => own[id],
    write: (id: string, field: string, text: string) =>
      setOwn((old) => ({ ...old, [id]: { ...old[id], [field]: text } })),
    drop: (id: string) => setOwn(({ [id]: _, ...others }) => others),
  };
}
