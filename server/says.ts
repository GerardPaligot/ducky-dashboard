import { registerHooks } from "node:module";
import { said } from "../shared/words.ts";

// The service on Linux loads this file before the server, so that the code of Ducky has the
// words of a computer that is not a Mac.
const own = new URL("..", import.meta.url).href;

registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    const { source } = loaded;
    if (!source || !url.startsWith(own) || url.includes("/node_modules/"))
      return loaded;
    const text =
      typeof source === "string" ? source : new TextDecoder().decode(source);
    return { ...loaded, source: said(text) };
  },
});
