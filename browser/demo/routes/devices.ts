import { Refusal, type Route } from "../route.ts";

const refuse = () => {
  throw new Refusal(409, "The demo cannot pair devices.");
};

// Without an address for other devices, the page says how to get one.
export const devices: Route[] = [
  {
    call: "devices",
    answer: () => ({ devices: [] }),
  },
  { call: "pairing-key", answer: refuse },
  { method: "POST", path: "/api/devices/notifications", answer: refuse },
  { call: "remove-device", answer: refuse },
  { call: "pair", answer: refuse },
];
