import { matchPath } from "../../shared/paths.ts";
import { Refusal } from "./route.ts";
import * as features from "./routes/index.ts";

export const routes = Object.values(features).flat();

const reply = (status: number, body: unknown) =>
  Response.json(body, { status });

// Stands in for the server. It answers the same addresses from sample data, so
// the rest of the page does not know the difference.
export async function answer(
  address: string,
  { method = "GET", body }: RequestInit = {},
): Promise<Response> {
  const { pathname, searchParams } = new URL(address, "http://demo");
  for (const route of routes) {
    // The projects of the demo have names for IDs.
    const params = matchPath(route.path, pathname, /^[\w-]+$/);
    if (!params || route.method !== method) continue;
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
