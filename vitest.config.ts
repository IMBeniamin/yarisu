import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrationsPath = path.join(import.meta.dirname, "migrations");
      const migrations = await readD1Migrations(migrationsPath);

      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            YARISU_API_TOKEN: "test-api-token",
            YARISU_MCP_TOKEN: "test-mcp-token",
            SESSION_SECRET: "test-session-secret-32-bytes-minimum",
            OIDC_CLIENT_ID: "yarisu",
            OIDC_CLIENT_SECRET: "test-oidc-secret",
          },
        },
      };
    }),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
