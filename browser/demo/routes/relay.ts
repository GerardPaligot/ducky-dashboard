import { relayUrl, type RelayAnswer } from "../../../shared/schema/relay.ts";
import { relay as sample } from "../data/relay.ts";
import { Refusal, type Call, type Route } from "../route.ts";

// Until the page is loaded again.
let now = sample;

// The computers that joined to run agents.
export const joined = () => now.pairings.filter((p) => p.kind === "run");

function use({ value: { url } }: Call<{ url: string | null }>) {
  if (url && !relayUrl.safeParse(url).success)
    throw new Refusal(
      400,
      "The address must look like https://relay.example.com, without a path.",
    );
  const pairings = now.pairings.map((p) => ({ ...p, isHere: false }));
  now = {
    ...{ allow: sample.allow, pairings },
    ...(url
      ? { url, state: "ready", since: new Date().toISOString() }
      : { state: "off" }),
  };
}

export const relay: Route[] = [
  {
    method: "GET",
    path: "/api/relay",
    answer: (): RelayAnswer => ({ csrf: "", ...now }),
  },
  { method: "POST", path: "/api/relay", answer: use },
  {
    method: "POST",
    path: "/api/relay/link",
    answer() {
      throw new Refusal(409, "The demo cannot pair computers.");
    },
  },
  {
    method: "POST",
    path: "/api/relay/remove",
    answer({ value: { id } }: Call<{ id: string }>) {
      now = { ...now, pairings: now.pairings.filter((p) => p.id !== id) };
    },
  },
];
