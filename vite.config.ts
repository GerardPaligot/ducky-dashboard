import { defineConfig, type Plugin } from "vite";
import tailwind from "@tailwindcss/vite";
import { said } from "./shared/words.ts";

// For a release on a computer that is not a Mac.
const words: Plugin = {
  name: "ducky-words",
  enforce: "pre",
  transform: (code, id) =>
    /\.tsx?$/.test(id) && !id.includes("/node_modules/")
      ? { code: said(code), map: null }
      : undefined,
};

export default defineConfig({
  root: "browser",
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [
    tailwind(),
    ...(process.env.DUCKY_WORDS === "computer" ? [words] : []),
  ],
});
