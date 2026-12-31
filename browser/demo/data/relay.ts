import { type RelayAnswer } from "../../../shared/schema/relay.ts";
import { ago } from "./basics.ts";

export const relay: Omit<RelayAnswer, "csrf"> = {
  url: "https://relay.example.com",
  allow: "RELAY_ALLOW=an-invented-address-for-this-example-000000",
  ...{ state: "ready", since: ago(190) },
  pairings: [
    {
      ...{ id: "sample-pairing-studio0", name: "Studio Tower" },
      ...{ kind: "run", pairedAt: ago(20_000), lastAt: ago(2), isHere: true },
    },
    {
      ...{ id: "sample-pairing-mini00", name: "Mac mini", kind: "run" },
      ...{ pairedAt: ago(30_000), lastAt: ago(3), isHere: true },
    },
    {
      ...{ id: "sample-pairing-laptop0", name: "Laptop", kind: "use" },
      ...{ pairedAt: ago(300), lastAt: ago(120), isHere: false },
    },
  ],
};
