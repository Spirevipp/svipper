import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [svelte({
    compilerOptions: {
      css: "injected",
      cssHash: ({ css, filename, hash }) => `svipper-${hash(`${filename}\n${css}`)}`,
    },
  })],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: "dist/ui",
    lib: { entry: "src/ui/entry.ts", formats: ["es"], fileName: "app" },
  },
});
