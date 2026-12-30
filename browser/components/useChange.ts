import { useMutation, useMutationState } from "@tanstack/react-query";
import { useState } from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client } from "../lib/client.ts";
import { Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";

const silent =
  "Ducky gave no answer. Look at what the page shows before you try again.";

const reasonOf = (error: Error) =>
  error instanceof Refused ? error.message : silent;

type Kind<Request> = {
  // Its address, after `/api/`.
  path: string;
  // What Ducky knows once it accepted the request.
  apply: (data: Snapshot, request: Request) => Snapshot;
  notice: (request: Request) => string;
  // Each choice counts, and the other requests happen once.
  isChoice: (request: Request) => boolean;
  // Whether only a refresh shows what it did.
  starts: (request: Request) => boolean;
};

// Changes what an agent proposes for a project. Its place shows `failed`. The key holds no
// dialog, because an agent can take long to start.
export function useChange<Request>(
  projectId: string,
  { apply, isChoice, notice, path, starts }: Kind<Request>,
) {
  type Change = { request: Request; saved?: () => void };
  const { data, notify, refresh, report } = useDucky();
  const gone = useGone();
  const mutationKey = [path, projectId];
  const [failed, setFailed] = useState<{ request: Request; reason: string }>();
  const { mutate } = useMutation({
    mutationKey,
    // One after the other, so that a quick second choice is not lost.
    scope: { id: `${path} ${projectId}` },
    async mutationFn({ request }: Change) {
      await send("/api/" + path, request, "Nothing was changed.");
      // A refresh can take seconds, and the page must not show the old state meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) => old && apply(old, request),
      );
      if (starts(request)) await refresh();
    },
    onSuccess(_, { request, saved }) {
      saved?.();
      report(notice(request));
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
  return {
    // With the choices that are being saved, so that a control shows them at once.
    now: sending.filter(isChoice).reduce(apply, data),
    busy: sending.length > 0,
    failed,
    act(request: Request, saved?: () => void) {
      // Two clicks can come before the page knows that it is busy.
      if (!isChoice(request) && client.isMutating({ mutationKey })) return;
      setFailed(undefined);
      mutate({ request, saved });
    },
  };
}
