import { type PageCall } from "../../shared/page-calls.ts";

export interface Call<Value = unknown> {
  // The values of the address.
  query: URLSearchParams;
  // What the page sent with a change.
  value: Value;
}

// What the demo answers to a call of the page.
export type Route = {
  call: PageCall;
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
