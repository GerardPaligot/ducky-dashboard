import { settingNames } from "../../shared/setting-names.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { Fragment } from "react";
import {
  accountKey,
  overQuota,
  quotaOf,
  windowNames,
  windowsOf,
} from "../../shared/quotas.ts";
import { firstLimits } from "../../shared/limits.ts";
import { type Queue } from "../../shared/schema/limits.ts";
import {
  type AccountRef,
  type Quota,
  type QuotaLimit,
} from "../../shared/schema/quotas.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { useDucky } from "../lib/ducky.ts";
import { limitForm, useLimitChange } from "../lib/limits.ts";
import { useQuotas, whenText } from "../lib/quotas.ts";
import { ago } from "../../shared/state/work.ts";
import { AccountReason, useAccountName } from "./Accounts.tsx";
import { type AgentChoice } from "./AgentFields.tsx";

// An older number says its age.
const fresh = 5 * 60_000;

// For a window without a reset.
const silent = ({ orchestrator }: AccountRef) =>
  orchestratorNames[orchestrator] + " does not say when it starts again";

// What an account used in each window, and when each one starts again.
function Windows({
  model,
  quota,
  limit,
}: {
  // The one of a start. Without it, the limits of every group of models show.
  model?: string;
  quota: Quota;
  limit: QuotaLimit;
}) {
  const now = Date.now();
  return (
    <>
      <ul className="quota-windows">
        {windowsOf(quota, model).map((w, i, all) => {
          const { group, kind, resetsAt, used } = w;
          const holds = (used: number, limit: QuotaLimit) =>
            overQuota(
              { ...quota, groups: undefined, windows: [{ ...w, used }] },
              limit,
              now,
            );
          const over = holds(used, limit);
          // Even all of it would hold nothing, so its number is about the time before.
          const past = !holds(100, 100);
          const percent = Math.floor(used);
          return (
            <Fragment key={[group, kind].join(" ")}>
              {group && group !== all[i - 1]?.group && (
                <li className="quota-group">{group}</li>
              )}
              <li className={over && "over"}>
                <span>{windowNames[kind]}</span>
                <i aria-hidden>
                  <i
                    style={{ width: past ? 0 : Math.min(percent, 100) + "%" }}
                  />
                </i>
                <b>{past ? "No number" : percent + "%"}</b>
                <small>
                  {resetsAt
                    ? `${past ? "Started" : "Starts"} again ${whenText(resetsAt)}`
                    : !past && silent(quota)}
                </small>
              </li>
            </Fragment>
          );
        })}
      </ul>
      {now - Date.parse(quota.at) > fresh && (
        <small>These numbers are from {ago(quota.at)}.</small>
      )}
    </>
  );
}

const useLimit = () => (useDucky().data.limits ?? firstLimits).account;

// The same for the account of a form. Nothing when its tool gives no number.
export function AccountUse({
  account,
  model,
}: {
  account: AccountRef;
  model?: string;
}) {
  const { data, isError } = useQuotas();
  const limit = useLimit();
  const quota = quotaOf(data, account);
  if (!quota)
    return (data ? data.errors?.[account.orchestrator] : isError) ? (
      <small>Ducky could not read what this account used.</small>
    ) : null;
  return (
    <div className="account-use">
      <Windows model={model} quota={quota} limit={limit} />
    </div>
  );
}

export type UsedAccount = {
  ref: AccountRef & { model?: string };
  name: string;
};

// The accounts that a start uses. Ducky does not know the one of every agent.
export function usedAccounts(
  choices: AgentChoice[],
  // The agent that exists and gets the work instead.
  agent?: Omit<AccountRef, "account"> & { account?: string },
): UsedAccount[] {
  if (agent)
    return agent.account
      ? [
          {
            name: "The account of this agent",
            ref: { ...agent, account: agent.account },
          },
        ]
      : [];
  return choices.flatMap(
    ({ accounts: { account, orchestrator, provider }, computer, value }) =>
      // Ducky does not read what the accounts of another computer used.
      account && !computer
        ? {
            name: account.name,
            ref: {
              ...{ orchestrator, provider, account: account.id },
              model: value.model,
            },
          }
        : [],
  );
}

// Warns about the accounts of a start that are over the limit. The owner still decides.
export function QuotaWarnings({
  accounts,
  later,
}: {
  accounts: UsedAccount[];
  // It is planned, so it waits by itself.
  later: boolean;
}) {
  const { data } = useQuotas();
  const limit = useLimit();
  if (!data) return null;
  // A designer and a builder can have the same one, with the same model.
  const once = new Map(
    accounts.map((used) => [
      [accountKey(used.ref), used.ref.model].join(" "),
      used,
    ]),
  );
  return [...once].map(([key, { ref, name }]) => {
    const over = overQuota(quotaOf(data, ref), limit, undefined, ref.model);
    return (
      over && (
        <p key={key} className="waiting" role="status">
          {name} used {Math.floor(over.used)}% of its limit for the{" "}
          {windowNames[over.kind].toLowerCase()}
          {over.group && ` (${over.group})`}, and planned work waits from{" "}
          {limit}%.{" "}
          {later
            ? "If this is still so when it can start, it waits for the reset."
            : "The agent can stop before its work is done."}
          {over.resetsAt
            ? ` The reset is ${whenText(over.resetsAt)}.`
            : ` ${silent(ref)}.`}
        </p>
      )
    );
  });
}

// When a start that waits for its account goes on. The reason is before it.
export const GoesOn = ({ queue }: { queue?: Queue }) =>
  queue?.tool?.account ? (
    <AccountReason wanted={{ ...queue.tool, account: queue.tool.account }}>
      It goes on by itself once the account can be used there.{" "}
    </AccountReason>
  ) : queue?.tool?.plugin ? (
    <>It goes on by itself once the plugin is there. </>
  ) : queue?.tool ? (
    <>It goes on by itself once the tool is back. </>
  ) : queue?.computer ? (
    <>It goes on by itself once the computer answers. </>
  ) : (
    queue?.account && (
      <>
        {queue.account.until
          ? `It goes on by itself after the reset, ${whenText(queue.account.until)}.`
          : `${silent(queue.account)}. It goes on by itself once the account is under the limit.`}{" "}
      </>
    )
  );

function Account({
  account,
  quota,
  limit,
}: {
  account: AccountRef;
  // Absent when its tool never gave a number.
  quota?: Quota;
  limit: QuotaLimit;
}) {
  const { orchestrator, provider } = account;
  const { name, problem } = useAccountName(account);
  return (
    <div className="quota-account">
      <b>{name ?? problem}</b>{" "}
      <small>
        {toolName({ orchestrator, provider })} ·{" "}
        {orchestratorNames[orchestrator]}
      </small>
      {quota ? (
        <Windows quota={quota} limit={limit} />
      ) : (
        <p>
          <small>Unknown</small>
        </p>
      )}
    </div>
  );
}

const choices = Array.from({ length: 11 }, (_, i) => 50 + i * 5);

// What each account used, and from where the planned work waits.
export function QuotaSettings() {
  const { data, error, refetch } = useQuotas();
  const { act, limits } = useLimitChange();
  const { bots = [] } = useDucky().data;
  if (!data)
    return error ? (
      <p role="alert" className="mt-6">
        {error.message}{" "}
        <button className="inline-action" onClick={() => void refetch()}>
          Retry
        </button>
      </p>
    ) : (
      <p className="muted mt-6">Reading what the accounts used…</p>
    );
  const limit = limits.account;
  // Also those of the bots, whose tool can say nothing.
  const accounts = new Map(
    [
      ...data.accounts,
      ...bots.flatMap(({ settings: { orchestrator, provider, account } }) =>
        account ? { orchestrator, provider, account } : [],
      ),
    ].map((ref): [string, AccountRef] => [accountKey(ref), ref]),
  );
  return (
    <section>
      <h2>Accounts</h2>
      <div className="panel">
        <div className="setting">
          <label>
            {settingNames.account}
            <select
              value={limit}
              onChange={({ target: { value } }) =>
                act({
                  type: "account",
                  account: value === "none" ? value : Number(value),
                })
              }
            >
              {choices.map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
              <option value="none">Never</option>
            </select>
          </label>
          <small>
            From this percentage, the agents that Ducky starts by itself wait
            for the reset of the account, and an agent that you start never
            waits.
          </small>
          <ClickNote form={limitForm("account")} />
        </div>
        {[...accounts].map(([key, account]) => (
          <Account
            key={key}
            account={account}
            quota={quotaOf(data, account)}
            limit={limit}
          />
        ))}
      </div>
      {Object.entries(data.errors ?? {}).map(([tool, reason]) => (
        <p key={tool} className="failed">
          Cannot read what the accounts used. {reason}
        </p>
      ))}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </section>
  );
}
