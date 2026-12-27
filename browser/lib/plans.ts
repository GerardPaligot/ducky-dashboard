import { useIsMutating, useMutation } from "@tanstack/react-query";
import { type PlanRequest } from "../../shared/schema/plans.ts";
import { holding, isHeld } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { launchNotice, launchedOf, refreshAccounts } from "./launch.ts";
import { type Entry } from "./work.ts";

function planNotice(value: PlanRequest, answer: unknown) {
  if (value.type === "create")
    return value.replaces ? "Plan changed" : "Agent planned";
  if (value.type === "cancel") return "Plan removed";
  if (value.type === "pause")
    return value.paused ? "Planned starts paused" : "Planned starts resumed";
  const started = launchedOf(answer);
  return started ? launchNotice(started) : "Agent launched";
}

export type Planning = ReturnType<typeof usePlanning>;

// Changes the planned agents. A dialog shows `error` itself. A page has no place
// for it, so it asks for a notice. `back` is the task to stay on, or to return to.
export function usePlanning({
  notice = false,
  back,
}: { notice?: boolean; back?: Entry } = {}) {
  const { finish, finishOn, go, notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error } = useMutation({
    mutationKey: holding("plan"),
    mutationFn: (value: PlanRequest) => send("/api/plans", value),
    onSuccess(answer, value) {
      report(planNotice(value, answer));
      if (back) {
        if (!gone.current) finishOn(back);
        return;
      }
      finish();
      // The overview lists every plan.
      if (value.type === "create") go("Overview");
    },
    onError(error) {
      if (notice || gone.current) notify(error.message, true);
      refreshAccounts();
    },
    onSettled: () => void refresh(),
  });
  return {
    busy: useIsMutating({ mutationKey: holding("plan") }) > 0,
    error,
    act(value: PlanRequest) {
      if (!isHeld("plan")) mutate(value);
    },
  };
}
