import { useQuery } from "@tanstack/react-query";
import { type ComputerId } from "../../shared/places.ts";
import { type ThereState } from "../../shared/schema/accounts.ts";
import { standInList, type StandInRow } from "../../shared/schema/stand-ins.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { useChoices, useClick } from "../lib/clicking.ts";
import { read, remote } from "../lib/connection.ts";
import { ClickNote } from "./ClickNotes.tsx";

const states: Record<ThereState, string> = {
  same: "The same account is there",
  allowed: "Another account is allowed",
  usual: "Uses the usual account there",
  missing: "Not there",
  signedOut: "Signed out there",
  unread: "Ducky could not read the accounts",
  noTool: "Its tool cannot start there",
};

// Which account of another computer takes the place of one of this Mac that it does not have.
export function StandIns({ id, name }: { id: ComputerId; name: string }) {
  const { data, error, refetch } = useQuery({
    queryKey: ["stand-ins", id],
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/stand-ins?" + new URLSearchParams({ computer: id }),
        standInList,
        {
          signal,
          failure: "Cannot read the accounts there.",
        },
      ),
  });
  if (error)
    return (
      <small role="alert" className="failed">
        {error.message}{" "}
        <button className="inline-action" onClick={() => void refetch()}>
          Retry
        </button>
      </small>
    );
  if (!data) return <small>Reading the accounts there…</small>;
  if (!data.rows.length) return null;
  return (
    <section className="stand-ins" aria-label={"Accounts on " + name}>
      <h3>Accounts of your bots</h3>
      <ul>
        {data.rows.map((row) => (
          <Row
            key={[row.orchestrator, row.provider, row.account].join(" ")}
            {...{ computer: id, on: name, row }}
          />
        ))}
      </ul>
    </section>
  );
}

function Row({
  computer,
  on,
  row,
}: {
  computer: ComputerId;
  // The name of the computer.
  on: string;
  row: StandInRow;
}) {
  const act = useClick();
  const { account, choices, name, orchestrator, problem, provider, state } =
    row;
  const key = { computer, orchestrator, provider, account };
  const scope = "stand-in " + JSON.stringify(key);
  // The last choice, before the list has it.
  const last = useChoices("standIn").findLast(
    (c) =>
      c.computer === computer &&
      c.orchestrator === orchestrator &&
      c.provider === provider &&
      c.account === account,
  );
  const other = last ? last.other : row.other;
  const tool = `${toolName(row)} in ${orchestratorNames[orchestrator]}`;
  const title = name ?? "Account unknown";
  const allowed = choices.find((a) => a.id === other)?.name;
  return (
    <li>
      <span className="wrap-anywhere">
        {tool} · <b>{title}</b>
      </span>
      <small
        className={
          ["same", "allowed", "usual"].includes(state) ? "passed" : "waiting"
        }
      >
        {state === "noTool" ? problem : states[state]}
      </small>
      {/* Nothing can take the place of the usual account. */}
      {state !== "usual" &&
        state !== "noTool" &&
        (remote ? (
          <small className="wrap-anywhere">
            Allowed in its place ·{" "}
            {other ? (allowed ?? "Account unknown") : "Nothing"}
          </small>
        ) : (
          <label>
            Allow in its place
            <select
              aria-label={`Allow in place of ${title} on ${on}`}
              value={other ?? ""}
              onChange={(e) =>
                act({
                  ...{ kind: "standIn", title: `${tool} on ${on}`, scope },
                  request: { ...key, other: e.target.value || null },
                })
              }
            >
              <option value="">Nothing</option>
              {other && !allowed && (
                <option value={other} disabled>
                  An account that cannot be used
                </option>
              )}
              {choices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      <ClickNote scope={scope} />
    </li>
  );
}
