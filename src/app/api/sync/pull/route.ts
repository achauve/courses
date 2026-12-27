import { createSyncRoutes } from "@/server/sync/http";

const routes = createSyncRoutes();

/** Seconds: past it, the host stops the function. */
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return routes.pull(request);
}
