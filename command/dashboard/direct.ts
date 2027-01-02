// The addresses of the service that the page still calls by themselves. A browser reaches no
// other one. The list only gets shorter: see `one-door.quick.test.ts`.
import { matchPath } from "../../shared/paths.ts";
import { type Find } from "./serve.ts";

export const direct = [
  "GET /api/bug-tests",
  "POST /api/bug-tests",
  "GET /api/compass",
  "POST /api/compass",
  "GET /api/costs/task",
  "GET /api/costs/project",
  "GET /api/events",
  "GET /api/garden",
  "POST /api/garden",
  "POST /api/goals",
  "POST /api/lessons",
  "GET /api/lessons/corrections",
  "GET /api/lessons/rules",
  "GET /api/lessons/team",
  "POST /api/lessons/team",
  "GET /api/own-bots",
  "GET /api/own-bots/skills",
  "GET /api/own-bots/try",
  "POST /api/own-bots",
  "GET /api/quotas",
  "GET /api/results",
  "GET /api/results/suspects",
  "POST /api/results",
];

export const findDirect: Find = ({ method, url }) => {
  const isKnown = direct.some((one) => {
    const [known, path] = one.split(" ");
    return known === method && matchPath(path, url.pathname);
  });
  return isKnown ? { path: url.pathname + url.search } : undefined;
};
