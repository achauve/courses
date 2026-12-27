import { createAuthRoutes } from "@/server/auth/routes";

const routes = createAuthRoutes();

/** Seconds: past it, the host stops the function. */
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return routes.request(request);
}
