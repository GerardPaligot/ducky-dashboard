import { useQueries } from "@tanstack/react-query";
import { type ComputerId } from "../../shared/places.ts";
import { lacksAccount } from "../../shared/schema/accounts.ts";
import { type BotSettings } from "../../shared/schema/bots.ts";
import {
  setupAnswer,
  type SetupAnswer,
} from "../../shared/schema/stand-ins.ts";
import { nameOf } from "../../shared/state/computers.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { AccountReason } from "./Accounts.tsx";

const lineOf = ({ name, problem, state }: SetupAnswer) =>
  problem ??
  {
    same: "the same account",
    allowed: `${name}, which you allowed`,
    usual: `${name}, its usual account`,
    away: "does not answer, so nothing was checked",
    // These always have a problem.
    ...{ missing: "", signedOut: "", unread: "", noTool: "" },
  }[state];

// Whether each of these computers can start agents with this setup.
export function SetupsThere({
  settings,
  computers,
  bot,
}: {
  settings: BotSettings;
  computers: ComputerId[];
  // Its ID, for its name in a reason.
  bot?: string;
}) {
  const { data } = useDucky();
  const { account, model, orchestrator, provider, reasoning } = settings;
  const answers = useQueries({
    queries: computers.map((computer) => ({
      queryKey: ["setups", computer, bot, settings],
      staleTime: 60_000,
      retry: false,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        read(
          "/api/setups?" +
            new URLSearchParams({
              ...{ computer, orchestrator, provider, account },
              ...(model && { model }),
              ...(reasoning && { reasoning }),
              ...(bot && { bot }),
            }),
          setupAnswer,
          { signal, failure: "Ducky could not check this computer." },
        ),
    })),
  });
  return computers.map((computer, i) => {
    const { data: found, error, refetch } = answers[i];
    return (
      <small
        key={computer}
        className={
          "block wrap-anywhere" + (found?.problem || error ? " waiting" : "")
        }
        role="status"
      >
        <AccountReason
          wanted={
            found && lacksAccount(found.state)
              ? { orchestrator, provider, account }
              : undefined
          }
        >
          {nameOf(data, computer)}:{" "}
          {found ? lineOf(found) : (error?.message ?? "Checking…")}
          {!found && error && (
            <>
              {" "}
              <button
                type="button"
                className="inline-action"
                aria-label={"Retry " + nameOf(data, computer)}
                onClick={() => void refetch()}
              >
                Retry
              </button>
            </>
          )}
        </AccountReason>
      </small>
    );
  });
}
