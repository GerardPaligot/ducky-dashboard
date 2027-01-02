import { callsPath, pageCalls } from "../../shared/page-calls.ts";
import { Refusal } from "./route.ts";
import * as features from "./routes/index.ts";

export const routes = Object.values(features).flat();

const reply = (status: number, body: unknown) =>
  Response.json(body, { status });

// Stands in for the server. It answers the same calls from sample data, so
// the rest of the page does not know the difference.
export async function answer(
  address: string,
  { method = "GET", body }: RequestInit = {},
): Promise<Response> {
  const { pathname, searchParams } = new URL(address, "http://demo");
  const route = routes.find(({ call }) => callsPath + call === pathname);
  if (!route || pageCalls[route.call].method !== method)
    return reply(404, { error: "Not found." });
  const value = body && JSON.parse(String(body));
  try {
    const answer = await route.answer({ query: searchParams, value });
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
