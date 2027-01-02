import { type PageCall } from "../../shared/page-calls.ts";

export interface Call<Value = unknown> {
  // The parts that the path names, such as ":id", still encoded.
  params: Record<string, string>;
  query: URLSearchParams;
  // What the page sent with a change.
  value: Value;
}

// A call of the page, or an address of the service, and what the demo answers there.
export type Route = (
  { call: PageCall } | { method: "GET" | "POST"; path: string }
) & {
  // Without a result, the page reads that the change was made.
  answer(call: Call<any>): unknown;
};

export class Refusal extends Error {
  status: number;
  // The task whose text the owner has to confirm first.
  confirm?: string;
  // Those that the owner can choose from.
  projects?: { id: string; name: string }[];
  constructor(
    status: number,
    message: string,
    { confirm, projects }: Pick<Refusal, "confirm" | "projects"> = {},
  ) {
    super(message);
    this.status = status;
    this.confirm = confirm;
    this.projects = projects;
  }
}
