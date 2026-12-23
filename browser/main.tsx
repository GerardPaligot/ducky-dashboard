import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";
import { App, client } from "./App.tsx";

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

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
