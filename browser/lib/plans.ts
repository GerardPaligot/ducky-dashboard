import { useIsMutating, useMutation } from "@tanstack/react-query";
import { startLabel } from "../../shared/plans.ts";
import { type Condition, type PlanRequest } from "../../shared/schema/plans.ts";
import { holding, isHeld } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { launchNotice, launchedOf, refreshAccounts } from "./launch.ts";

// What a planned agent waits for, with the title that the owner chose.
export type Awaited = { condition: Condition; title: string };

type Change = { value: PlanRequest; awaited?: string };

function planNotice(
  { value, awaited = "" }: Change,
  answer: unknown,
  paused?: boolean,
) {
  if (value.type === "create")
    return (
      `${value.replaces ? "Plan changed" : "Agent planned"}. ${startLabel(value.condition, awaited)}` +
      (paused ? " Planned starts are paused now." : "")
    );
  if (value.type === "cancel") return "Plan removed";
  if (value.type === "pause")
    return value.paused ? "Planned starts paused" : "Planned starts resumed";
  const started = launchedOf(answer);
  return started ? launchNotice(started) : "Agent launched";
}

export type Planning = ReturnType<typeof usePlanning>;

// Changes the planned agents. A dialog shows `error` itself. A page has no place
// for it, so it asks for a notice.
export function usePlanning({ notice = false } = {}) {
  const { data, finish, notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error } = useMutation({
    mutationKey: holding("plan"),
    mutationFn: ({ value }: Change) => send("/api/plans", value),
    onSuccess(answer, change) {
      report(planNotice(change, answer, data.plans?.paused));
      finish();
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
    // `awaited` is the title of what a new plan waits for.
    act(value: PlanRequest, awaited?: string) {
      if (!isHeld("plan")) mutate({ value, awaited });
    },
  };
}
