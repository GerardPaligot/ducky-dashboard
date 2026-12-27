import { useMutation } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type StarRequest } from "../../shared/schema/stars.ts";
import { withStar } from "../../shared/stars.ts";
import { client } from "./client.ts";
import { Refused, send } from "./connection.ts";
import { useDucky } from "./ducky.ts";

const failure = "The star was not saved.";

// The stars that are being saved, in the order of the clicks. `useMutationState` would
// hold them too, but in the whole page it delays what every other save shows.
let saving: StarRequest[] = [];
const listeners = new Set<() => void>();
function setSaving(next: StarRequest[]) {
  saving = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Adds or removes a star.
export function useStar() {
  const { notify, refresh } = useDucky();
  return useMutation({
    // One after the other, so that the last click wins.
    scope: { id: "star" },
    // Without a network, fail now instead of waiting for it.
    networkMode: "always",
    onMutate: (request: StarRequest) => setSaving([...saving, request]),
    async mutationFn(request: StarRequest) {
      await send("/api/stars", request, failure);
      // A refresh can take seconds, and the page must not show the old star meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) => old && { ...old, starred: withStar(old.starred, request) },
      );
    },
    onError: (error) =>
      notify(error instanceof Refused ? error.message : failure, true),
    onSettled(_data, _error, request) {
      setSaving(saving.filter((r) => r !== request));
      void refresh();
    },
  }).mutate;
}

// The saved stars with those that are being saved, so that every place shows a click
// at once and a failure takes it back.
export const useStarred = (saved: string[] = []) =>
  useSyncExternalStore(subscribe, () => saving).reduce(withStar, saved);
