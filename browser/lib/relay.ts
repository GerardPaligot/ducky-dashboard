import {
  type RelayAnswer,
  type RelayKind,
  type RelayReason,
} from "../../shared/schema/relay.ts";

export const kinds: Record<RelayKind, string> = {
  use: "Uses Ducky",
  run: "Runs agents",
};

export const states: Record<
  RelayAnswer["state"],
  { tone: string; label: string }
> = {
  off: { tone: "idle", label: "Off" },
  connecting: { tone: "running", label: "Connecting…" },
  ready: { tone: "passed", label: "Answers" },
  away: { tone: "waiting", label: "Does not answer" },
  unreadable: { tone: "failed", label: "Off" },
};

// What to check, for each reason.
export const helps: Record<RelayReason, string> = {
  unreachable:
    "Check that the relay runs, that its address is right, and that this Mac is on the network.",
  certificate:
    "The certificate of its web server is not valid for this address, or is too old. Correct it there.",
  refused:
    "It does not know this Ducky. Add this line to the settings of the relay, then start it again.",
  full: "Its web server answers, but not the relay. Check that the relay runs, and that the web server forwards to it.",
  other:
    "Something else answers at this address. Check that the web server forwards WebSocket to the relay.",
};

const day = 86_400_000;

export const isNew = (pairedAt: string) =>
  Date.now() - Date.parse(pairedAt) < day;
