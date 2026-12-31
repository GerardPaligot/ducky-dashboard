import { computerId, type ComputerId } from "../../shared/places.ts";
import { toolsOn } from "../../shared/schema/computers.ts";
import { type AccountRef } from "../../shared/schema/quotas.ts";
import {
  standInRequest,
  type StandInList,
  type StandInRow,
} from "../../shared/schema/stand-ins.ts";
import { toolName } from "../../shared/tool-names.ts";
import {
  accountThere,
  canUse,
  isOfThisMac,
  sharedReads,
  shown,
  stillAllowed,
} from "../accounts-there.ts";
import { nameIn, notSetUp } from "../elsewhere.ts";
import { readAccounts } from "../launch-accounts.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const standIns: Routes = ({ bots, services, standIns: saved }) => {
  const find = ({ orchestrator }: AccountRef) =>
    services.orchestrators.find((o) => o.id === orchestrator);

  async function rowOf(
    ref: AccountRef,
    computer: ComputerId,
  ): Promise<StandInRow> {
    const reads = sharedReads(services);
    const orchestrator = find(ref)!;
    const { account, provider } = ref;
    const [here, there, found] = await Promise.all([
      reads.here(orchestrator, provider),
      reads.there(orchestrator, provider, computer),
      accountThere(services, ref, account, computer, { reads }),
    ]);
    const mine = here?.find((a) => a.id === account);
    const listed = Array.isArray(there) ? there : [];
    const allowed = saved.get({ ...ref, computer });
    // One that does not count any more takes no place.
    const counts =
      !mine || !Array.isArray(there) || stillAllowed(mine, listed, allowed);
    return {
      ...ref,
      name: mine?.name,
      state: found.state,
      other: counts ? allowed?.other : undefined,
      choices: shown(listed.filter(canUse)),
      problem: "problem" in found ? found.problem : undefined,
    };
  }

  return [
    {
      method: "GET",
      path: "/api/stand-ins",
      async answer({ query }) {
        const { data: computer } = computerId.safeParse(query.get("computer"));
        const known = services.computers?.on().find((c) => c.id === computer);
        if (!computer || !known)
          return refuse(409, "This computer is not on in Ducky.");
        if (services.computers!.link(computer)?.state().kind !== "ready")
          return refuse(502, `${known.name} does not answer.`);
        const refs = [
          ...bots
            .list()
            .filter((b) => !b.deleted)
            .map((b) => b.settings),
          ...saved.list(computer),
        ].flatMap(({ account, orchestrator, provider }) =>
          isOfThisMac(account) && toolsOn(known).includes(orchestrator)
            ? [{ orchestrator, provider, account }]
            : [],
        );
        const rows = new Map(refs.map((ref) => [JSON.stringify(ref), ref]));
        return ok({
          rows: await Promise.all(
            [...rows.values()]
              .filter((ref) => find(ref))
              .map((ref) => rowOf(ref, computer)),
          ),
        } satisfies StandInList);
      },
    },
    {
      method: "POST",
      path: "/api/stand-ins",
      // Another device must not choose which account pays for the work.
      access: {
        only: "mac",
        refusal: "Manage the other computers on your Mac.",
      },
      touches: "ducky",
      async answer({ value }) {
        const { data } = standInRequest.safeParse(value);
        const orchestrator = data && find(data);
        if (!orchestrator) return refuse(400, "Choose an account.");
        const { other, ...key } = data;
        const { account, computer, provider, ...tool } = key;
        const ref = { ...tool, provider };
        if (other === null) saved.remove(key);
        else {
          const unready = notSetUp(services, ref.orchestrator, computer);
          if (unready) return refuse(409, unready);
          const [here, there] = await Promise.all([
            orchestrator.accounts(provider).catch(() => null),
            readAccounts(services.tools, orchestrator, provider, computer),
          ]);
          const mine = here?.find((a) => a.id === account);
          if (!here || mine?.unread)
            return refuse(
              502,
              `Ducky could not read the ${toolName(ref)} accounts of this Mac.`,
            );
          if (!Array.isArray(there)) return there;
          if (!mine)
            return refuse(409, "This account is not on this Mac any more.");
          const chosen = there.find((a) => a.id === other);
          if (!canUse(chosen))
            return refuse(
              409,
              `This account was removed or signed out on ${nameIn(services, computer)}.`,
            );
          saved.set({
            ...{ ...key, other, owner: mine.owner },
            otherOwner: chosen!.owner,
          });
        }
        // What waited for it goes on at the next check.
        await services.tools?.again(ref, computer);
        return ok();
      },
    },
  ];
};
