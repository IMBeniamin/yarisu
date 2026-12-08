export interface AppEnv extends Env {
  YARISU_API_TOKEN?: string;
  YARISU_MCP_TOKEN?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  YARISU_DEV_AUTH_BYPASS?: string;
}
