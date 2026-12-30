export interface Call<Value = unknown> {
  // The parts that the path names, such as ":id", still encoded.
  params: Record<string, string>;
  query: URLSearchParams;
  // What the page sent with a change.
  value: Value;
}

// An address that Ducky answers, and what the demo answers there.
export interface Route {
  method: "GET" | "POST";
  path: string;
  // Without a result, the page reads that the change was made.
  answer(call: Call<any>): unknown;
}

export class Refusal extends Error {
  status: number;
  // The task whose text the owner has to confirm first.
  confirm?: string;
  constructor(status: number, message: string, confirm?: string) {
    super(message);
    this.status = status;
    this.confirm = confirm;
  }
}
