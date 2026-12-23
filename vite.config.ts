import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  root: "browser",
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [tailwind()],
});
