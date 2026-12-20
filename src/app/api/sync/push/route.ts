import { createSyncRoutes } from "@/server/sync/http";

const routes = createSyncRoutes();

export function POST(request: Request): Promise<Response> {
  return routes.push(request);
}
