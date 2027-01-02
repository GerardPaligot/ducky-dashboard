import { Refusal, type Route } from "../route.ts";

const answer = () => {
  throw new Refusal(403, "Only the command asks this.");
};

export const setup: Route[] = [
  { method: "GET", path: "/api/setup/export", answer },
  { method: "POST", path: "/api/setup/apply", answer },
  { method: "GET", path: "/api/setup/:part", answer },
];
