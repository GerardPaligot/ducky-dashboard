import {
  actionAsk,
  confirmAsk,
  type ActionList,
} from "../../shared/schema/confirmations.ts";
import { type Access } from "../access.ts";
import { ok, refuse, type Routes } from "../route.ts";

// Only for the command, on the computer of Ducky. The page has its own addresses.
const access: Access = {
  only: "mac",
  refusal: "Use the command on your Mac.",
};

const unreadable = "Ducky cannot read this action. Use ducky help.";

// The server runs the action, and says itself what it touched.
export const confirmations: Routes = ({ confirmations }) => [
  {
    method: "POST",
    path: "/api/confirmations/propose",
    access,
    touches: "ducky",
    async answer(call) {
      const { data } = actionAsk.safeParse(call.value);
      call.failure = "Ducky could not look at this action. Nothing was done.";
      return data
        ? ok(await confirmations.propose(data))
        : refuse(400, unreadable);
    },
  },
  {
    method: "POST",
    path: "/api/confirmations/confirm",
    access,
    touches: "ducky",
    async answer(call) {
      const { data } = confirmAsk.safeParse(call.value);
      return data
        ? ok(await confirmations.confirm(data, call))
        : refuse(400, unreadable);
    },
  },
  {
    method: "GET",
    path: "/api/actions",
    access,
    answer: () =>
      ok({
        actions: confirmations
          .list()
          .map(({ about, command, happened, name, needsCode, ...rest }) => ({
            ...{ name, command, about, needsCode, values: rest.values },
            place: rest.place ?? "project",
            // Nothing else looks for a lost answer without a code.
            asks: !needsCode && !!happened,
          })),
      } satisfies ActionList),
  },
  {
    method: "POST",
    path: "/api/actions",
    access,
    touches: "ducky",
    async answer(call) {
      const { data } = actionAsk.safeParse(call.value);
      return data
        ? ok(await confirmations.runNow(data, call))
        : refuse(400, unreadable);
    },
  },
];
