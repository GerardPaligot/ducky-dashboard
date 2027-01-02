import { matchPath } from "../../shared/paths.ts";
import { callsPath, pageCalls } from "../../shared/page-calls.ts";
import { Refusal, type Route } from "./route.ts";
import * as features from "./routes/index.ts";

export const routes = Object.values(features).flat();

const reply = (status: number, body: unknown) =>
  Response.json(body, { status });

function paramsOf(
  route: Route,
  asked: { method: string; pathname: string; searchParams: URLSearchParams },
) {
  if ("path" in route)
    return route.method === asked.method
      ? // The projects of the demo have names for IDs.
        matchPath(route.path, asked.pathname, /^[\w-]+$/)
      : undefined;
  const { method } = pageCalls[route.call];
  if (method !== asked.method || callsPath + route.call !== asked.pathname)
    return;
  return Object.fromEntries(
    [...asked.searchParams].map(([key, value]) => [
      key,
      encodeURIComponent(value),
    ]),
  );
}

// Stands in for the server. It answers the same addresses from sample data, so
// the rest of the page does not know the difference.
export async function answer(
  address: string,
  { method = "GET", body }: RequestInit = {},
): Promise<Response> {
  const { pathname, searchParams } = new URL(address, "http://demo");
  for (const route of routes) {
    const params = paramsOf(route, { method, pathname, searchParams });
    if (!params) continue;
    const value = body && JSON.parse(String(body));
    try {
      const answer = await route.answer({ params, query: searchParams, value });
      return reply(200, answer === undefined ? { ok: true } : answer);
    } catch (error) {
      if (error instanceof Refusal)
        return reply(error.status, {
          error: error.message,
          confirm: error.confirm,
          projects: error.projects,
        });
      throw error;
    }
  }
  return reply(404, { error: "Not found." });
}
