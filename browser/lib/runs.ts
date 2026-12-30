import { useMutation } from "@tanstack/react-query";
import { type Action } from "../../shared/schema/runs.ts";
import { holding } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { refreshAccounts } from "./launch.ts";

// Starts or stops an agent, then tells `done` if its account may differ.
export function useAction(
  // `terminal` when nobody can read what it does.
  done: (accountChanged: boolean, action: Action, terminal: boolean) => void,
) {
  const { refresh } = useDucky();
  return useMutation({
    mutationKey: holding("action"),
    mutationFn: async (action: Action) => {
      const answer = await send("/api/action", action, "Action failed");
      return {
        accountChanged: answer.accountChanged === true,
        terminal: answer.terminal === true,
      };
    },
    onSuccess({ accountChanged, terminal }, action) {
      void refresh();
      done(accountChanged, action, terminal);
    },
    onError: refreshAccounts,
  });
}
