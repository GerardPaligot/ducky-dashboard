import { accountFor } from "../shared/launch.ts";
import { type AccountChoices } from "../shared/schema/accounts.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { toolName } from "../shared/tool-names.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { type ComputerId } from "../shared/places.ts";
import { type Where } from "./located.ts";
import { type Projects, type Services } from "./services.ts";

type Failure = { status: number; body: { error: string } };

// The reason when its tool cannot start there now.
export async function readAccounts(
  tools: Services["tools"],
  orchestrator: ToolReads,
  provider: GlobalRequest["provider"],
  computer?: ComputerId,
): Promise<AccountChoices["accounts"] | Failure> {
  const ref = { orchestrator: orchestrator.id, provider };
  const read = () =>
    orchestrator.accounts(provider, computer).catch(() => null);
  const refreshed = tools?.refresh(orchestrator.id, computer);
  // Both at once when the last list has this tool. Else the list can spare the accounts.
  const early = tools?.offers(ref, computer) ? read() : undefined;
  await refreshed;
  const missing = tools?.missing(ref, { computer });
  if (missing) return { status: 409, body: { error: missing } };
  const accounts = await (early ?? read());
  return (
    accounts ?? {
      status: 502,
      body: {
        error: `Ducky could not read the ${toolName(ref)} accounts in ${orchestratorNames[orchestrator.id]}. Check that it is running.`,
      },
    }
  );
}

// The one that another computer uses when nobody chose.
export const usualThere = (
  accounts: AccountChoices["accounts"],
  provider: GlobalRequest["provider"],
) =>
  (accounts.find((a) => a.id === provider) ?? accounts.find((a) => a.unlisted))
    ?.id;

export async function chooseAccount(
  tools: Services["tools"],
  orchestrator: ToolReads,
  projects: Projects,
  sourceId: string,
  request: Pick<GlobalRequest, "orchestrator" | "provider" | "account"> & Where,
  // A planned start tries again when the tool is gone or could not check the account.
  planned = false,
  // The account is only the one of a bot. Nobody chose it for the computer of this start.
  fromBot = false,
): Promise<string | Failure> {
  const { computer, provider } = request;
  const accounts = await readAccounts(
    ...([tools, orchestrator, provider, computer] as const),
  );
  if (!Array.isArray(accounts))
    return planned ? { ...accounts, status: 502 } : accounts;
  const wanted = accounts.find((a) => a.id === request.account);
  const picked = computer && fromBot && !wanted ? undefined : request.account;
  if (planned && wanted?.unread)
    return {
      status: 502,
      body: {
        error: `${orchestratorNames[orchestrator.id]} could not check this ${toolName(request)} account. Try again.`,
      },
    };
  // The accounts of this Mac say nothing about another computer, also with the same ID. There
  // it is the one of the tool itself, or the only one that its orchestrator can use.
  const preferred = computer
    ? usualThere(accounts, provider)
    : projects.preferredAccount(sourceId, request);
  return (
    (computer && !picked && !preferred
      ? undefined
      : accountFor({ accounts, preferred }, picked)?.id) ?? {
      status: 409,
      body: {
        error: `Choose a ${toolName(request)} account that is signed in.`,
      },
    }
  );
}

export async function validateModel(
  orchestrator: ToolReads,
  {
    provider,
    model,
    reasoning,
    computer,
  }: Pick<GlobalRequest, "provider" | "model" | "reasoning"> & Where,
  account?: string,
) {
  if (!model && !reasoning) return;
  const choices = await orchestrator
    .models(provider, account, computer)
    .catch(() => null);
  if (!choices)
    return {
      status: 502,
      body: {
        error: `Could not check the model in ${orchestratorNames[orchestrator.id]}. Refresh the model list.`,
      },
    };
  const selected = choices.find((m) => m.id === model);
  if (
    !selected ||
    (reasoning && !selected.thinkingOptionIds.includes(reasoning))
  )
    return {
      status: 400,
      body: {
        error:
          "This model or reasoning level is not available. Choose another one.",
      },
    };
}
