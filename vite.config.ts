import { foldkit } from "@foldkit/vite-plugin"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [foldkit(process.env.SVIPPER_DEVTOOLS === "1" ? {} : { devToolsMcpPort: false })],
  optimizeDeps: { entries: ["index.html"] },
  server: {
    fs: { allow: ["index.html", "src/api.ts", "src/ideas-contract.ts", "src/web", "prompts/onboarding", "node_modules"] },
    watch: { ignored: ["**/vendor/**", "**/.svipper/**"] },
  },
})
