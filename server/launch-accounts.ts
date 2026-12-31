import { accountFor } from "../shared/launch.ts";
import { lacksAccount } from "../shared/schema/accounts.ts";
import { type AccountRef } from "../shared/schema/quotas.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { toolName } from "../shared/tool-names.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { type KnownAccount } from "./orchestrators/index.ts";
import { computerOf, type ComputerId } from "../shared/places.ts";
import { anyThere, isOfThisMac } from "./accounts-there.ts";
import { nameIn } from "./elsewhere.ts";
import { type Where } from "./located.ts";
import { type Projects, type Services } from "./services.ts";

// `account` is the one of this Mac that a bot has, when it is what is missing there. The page
// adds its name, because a reason can reach a prompt.
type Failure = {
  status: number;
  body: { error: string; account?: AccountRef };
};

// The reason when its tool cannot start there now.
export async function readAccounts(
  tools: Services["tools"],
  orchestrator: ToolReads,
  provider: GlobalRequest["provider"],
  computer?: ComputerId,
): Promise<KnownAccount[] | Failure> {
  const ref = { orchestrator: orchestrator.id, provider };
  const read = () =>
    orchestrator.accounts(provider, computer).catch(() => null);
  const refreshed = tools?.refresh(orchestrator.id, computer);
  // Both at once when the last list has this tool. Else the list can spare the accounts.
  const early = tools?.offers(ref, computer) ? read() : undefined;
  await refreshed;
  const missing = tools?.missing(ref, { computer });
  if (missing) return { status: 409, body: { error: missing.reason } };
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

export type ReadAccounts = typeof readAccounts;

// The one that another computer uses when nobody chose.
export const usualThere = (
  accounts: KnownAccount[],
  // The first account of a tool can have the ID of this tool.
  provider?: GlobalRequest["provider"],
) =>
  (
    accounts.find((a) => a.usual) ??
    accounts.find((a) => a.id === provider) ??
    accounts.find((a) => a.unlisted)
  )?.id;

type Request = Pick<GlobalRequest, "orchestrator" | "provider" | "account"> &
  Where;

export async function chooseAccount(
  services: Pick<
    Services,
    "computers" | "orchestrators" | "standIns" | "tools"
  >,
  orchestrator: ToolReads,
  projects: Projects,
  sourceId: string,
  request: Request,
  how: {
    // A planned start tries again when the tool is gone or could not check the account.
    planned?: boolean;
    // The name of the bot that starts.
    bot?: string;
  } = {},
): Promise<string | Failure> {
  const { computer, provider } = request;
  const { planned } = how;
  if (computer) return chooseThere(services, { ...request, computer }, how);
  const accounts = await readAccounts(services.tools, orchestrator, provider);
  if (!Array.isArray(accounts))
    return planned ? { ...accounts, status: 502 } : accounts;
  if (planned && accounts.find((a) => a.id === request.account)?.unread)
    return {
      status: 502,
      body: {
        error: `${orchestratorNames[orchestrator.id]} could not check this ${toolName(request)} account. Try again.`,
      },
    };
  const preferred = projects.preferredAccount(sourceId, request);
  return (
    accountFor({ accounts, preferred }, request.account)?.id ?? {
      status: 409,
      body: {
        error: `Choose a ${toolName(request)} account that is signed in.`,
      },
    }
  );
}

async function chooseThere(
  services: Parameters<typeof chooseAccount>[0],
  { account, computer, orchestrator, provider }: Request & { computer: string },
  { bot, planned }: { bot?: string; planned?: boolean },
): Promise<string | Failure> {
  const ref = { orchestrator, provider };
  const chosenOn = account && computerOf(account);
  if (chosenOn && chosenOn !== computer)
    return {
      status: 409,
      body: {
        error: `This account is on ${nameIn(services, chosenOn)}. Choose one of ${nameIn(services, computer)}.`,
      },
    };
  const found = await anyThere(services, ref, account, computer, { bot });
  // A list that could not be read says nothing about the account, so the next try asks again.
  if (found.state !== "unread")
    services.tools?.learnAccount(
      ref,
      { account, bot, computer },
      "problem" in found && lacksAccount(found.state)
        ? found.problem
        : undefined,
    );
  if ("account" in found) return found.account.id;
  return {
    status: planned || found.state === "unread" ? 502 : 409,
    body: {
      error: found.problem,
      ...(lacksAccount(found.state) &&
        isOfThisMac(account) && { account: { ...ref, account } }),
    },
  };
}

export async function validateModel(
  orchestrator: Pick<ToolReads, "id" | "models">,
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
