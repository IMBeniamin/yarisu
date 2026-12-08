/// <reference types="@cloudflare/vitest-plugin/types" />
import type { D1Migration } from "@cloudflare/vitest-plugin";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      YARISU_API_TOKEN?: string;
      YARISU_MCP_TOKEN?: string;
      SESSION_SECRET?: string;
      OIDC_CLIENT_ID?: string;
      OIDC_CLIENT_SECRET?: string;
      YARISU_DEV_AUTH_BYPASS?: string;
    }
    interface Exports {
      default: Fetcher;
    }
  }
}
