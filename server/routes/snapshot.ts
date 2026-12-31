import { type Shown } from "../refresh.ts";
import { type Picture, type Routes } from "../route.ts";

// `now` is for the owner who asks for a new refresh.
export const isNow = (query: URLSearchParams) => query.has("now");

// The text of the page is made once for each result, so this only puts in front of it
// what changes with each answer.
export function shown(
  run: string,
  csrf: string,
  { age, running, startedAt, checking, unanswered, json }: Shown<unknown>,
): Picture {
  const refresh = { age, running, run, startedAt, checking, unanswered };
  const first = JSON.stringify({ csrf, refresh }).slice(0, -1);
  return {
    type: "application/json",
    content: Buffer.from(first + "," + json().slice(1)),
  };
}

export const snapshot: Routes = ({ work, services, run, csrf }) => [
  {
    method: "GET",
    path: "/api/snapshot",
    async answer({ device, query, remember }) {
      if (device) remember(device.token);
      if (isNow(query)) services.pace.clicked(!device);
      return shown(run, csrf, await work.show(isNow(query)));
    },
  },
];
