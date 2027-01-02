import { Refusal, type Route } from "../route.ts";

const refuse = () => {
  throw new Refusal(409, "The demo cannot pair devices.");
};

// Without an address for other devices, the page says how to get one.
export const devices: Route[] = [
  {
    method: "GET",
    path: "/api/devices",
    answer: () => ({ devices: [] }),
  },
  { method: "POST", path: "/api/devices/key", answer: refuse },
  { method: "POST", path: "/api/devices/notifications", answer: refuse },
  { method: "POST", path: "/api/devices/remove", answer: refuse },
  { method: "POST", path: "/api/pair", answer: refuse },
];
