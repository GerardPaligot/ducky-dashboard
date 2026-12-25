import { QueryClient } from "@tanstack/react-query";
import { onChange } from "../demo/state.ts";
import { demoMode } from "./connection.ts";

// The demo answers without a network, even when the browser is offline.
const always = { networkMode: "always" } as const;

export const client = new QueryClient(
  demoMode ? { defaultOptions: { queries: always, mutations: always } } : {},
);

if (demoMode) onChange(() => client.invalidateQueries());

// The key of a request that its dialog must stay open for.
export const holding = (name: string) => ["holding", name];

export const isHeld = (name?: string) =>
  client.isMutating({ mutationKey: name ? holding(name) : ["holding"] }) > 0;
