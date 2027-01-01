import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles/index.css";
import { App } from "./App.tsx";
import { openScene } from "./demo/scenes.ts";
import { client } from "./lib/client.ts";

// Launch defaults saved before the rename.
try {
  for (const old of Object.keys(localStorage)) {
    if (!old.startsWith("factory.")) continue;
    const name = old.replace("factory.", "ducky.");
    if (localStorage.getItem(name) === null)
      localStorage.setItem(name, localStorage.getItem(old)!);
    localStorage.removeItem(old);
  }
} catch {
  // Storage is blocked, so there is nothing to carry over.
}

openScene(location.search);

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
