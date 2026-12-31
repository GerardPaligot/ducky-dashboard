import {
  linkRequest,
  relayRequest,
  removeRequest,
} from "../../shared/schema/relay.ts";
import { ok, refuse, type Routes } from "../route.ts";

// Who pairs a computer opens Ducky to it, so a phone cannot do that.
const access = {
  only: "mac",
  refusal: "Manage the relay on your Mac.",
} as const;

const none = () => refuse(409, "This Ducky cannot use a relay.");

export const relay: Routes = ({ services: { relay }, csrf }) => [
  {
    method: "GET",
    path: "/api/relay",
    access,
    answer: () =>
      ok({
        csrf,
        ...(relay?.look() ?? { allow: "", state: "off", pairings: [] }),
      }),
  },
  {
    method: "POST",
    path: "/api/relay",
    touches: "ducky",
    access,
    answer({ value }) {
      const parsed = relayRequest.safeParse(value);
      if (!parsed.success)
        return refuse(
          400,
          "The address must look like https://relay.example.com, without a path.",
        );
      if (!relay) return none();
      relay.use(parsed.data.url);
      return ok();
    },
  },
  {
    method: "POST",
    path: "/api/relay/link",
    touches: "ducky",
    access,
    answer({ value }) {
      const parsed = linkRequest.safeParse(value);
      if (!parsed.success)
        return refuse(400, "Choose what the computer does: use or run.");
      return relay ? ok(relay.offer(parsed.data.kind)) : none();
    },
  },
  {
    method: "POST",
    path: "/api/relay/remove",
    touches: "ducky",
    access,
    answer({ value }) {
      const parsed = removeRequest.safeParse(value);
      if (!parsed.success) return refuse(400, "Choose a paired computer.");
      if (!relay) return none();
      relay.remove(parsed.data.id);
      return ok();
    },
  },
];
