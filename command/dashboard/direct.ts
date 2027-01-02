// The addresses of the service that the page still calls by themselves. A browser reaches no
// other one. The list only gets shorter: see `one-door.quick.test.ts`.
import { matchPath } from "../../shared/paths.ts";
import { type Find } from "./serve.ts";

export const direct = [
  "GET /api/accounts",
  "POST /api/accounts",
  "POST /api/bots",
  "GET /api/bug-tests",
  "POST /api/bug-tests",
  "GET /api/compass",
  "POST /api/compass",
  "GET /api/computers",
  "POST /api/computers",
  "POST /api/computers/check",
  "POST /api/computers/clone",
  "POST /api/computers/runs-on",
  "GET /api/costs/task",
  "GET /api/costs/project",
  "GET /api/events",
  "GET /api/garden",
  "POST /api/garden",
  "POST /api/goals",
  "GET /api/harness/plugins",
  "GET /api/harness/check",
  "POST /api/harness",
  "POST /api/lessons",
  "GET /api/lessons/corrections",
  "GET /api/lessons/rules",
  "GET /api/lessons/team",
  "POST /api/lessons/team",
  "POST /api/limits",
  "GET /api/own-bots",
  "GET /api/own-bots/skills",
  "GET /api/own-bots/try",
  "POST /api/own-bots",
  "GET /api/quotas",
  "GET /api/relay",
  "POST /api/relay",
  "POST /api/relay/remove",
  "GET /api/results",
  "GET /api/results/suspects",
  "POST /api/results",
  "GET /api/stand-ins",
  "POST /api/stand-ins",
  "POST /api/team",
  "GET /api/tools",
  "POST /api/tools",
];

export const findDirect: Find = ({ method, url }) => {
  const isKnown = direct.some((one) => {
    const [known, path] = one.split(" ");
    return known === method && matchPath(path, url.pathname);
  });
  return isKnown ? { path: url.pathname + url.search } : undefined;
};
