import {
  type StandInList,
  type StandInRequest,
} from "../../../shared/schema/stand-ins.ts";
import {
  accountsOn,
  allowedOn,
  allowThere,
  findOn,
} from "../accounts-there.ts";
import { known } from "../data/accounts.ts";
import { type Call, type Route } from "../route.ts";
import { changed, read } from "../state.ts";

export const standIns: Route[] = [
  {
    method: "GET",
    path: "/api/stand-ins",
    answer({ query }): StandInList {
      const computer = query.get("computer")!;
      const { bots = [], computers = [] } = read();
      const tools = computers.find((c) => c.id === computer)?.tools ?? [];
      const refs = bots
        .map(({ settings }) => settings)
        .filter(({ orchestrator }) => tools.includes(orchestrator))
        .map(({ account, orchestrator, provider }) => ({
          ...{ orchestrator, provider, account },
        }));
      const rows = new Map(refs.map((ref) => [JSON.stringify(ref), ref]));
      return {
        rows: [...rows.values()].flatMap((ref) => {
          const { name: _, state, ...rest } = findOn(computer, ref).answer;
          if (state === "away") return [];
          return {
            ...{ ...ref, ...rest, state },
            name: known[ref.orchestrator][ref.provider]?.find(
              (a) => a.id === ref.account,
            )?.name,
            other: allowedOn(computer, ref.account),
            choices: accountsOn(ref),
          };
        }),
      };
    },
  },
  {
    method: "POST",
    path: "/api/stand-ins",
    answer({ value }: Call<StandInRequest>) {
      allowThere(value.computer, value.account, value.other);
      changed();
    },
  },
];
