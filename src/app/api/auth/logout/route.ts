import { createAuthRoutes } from "@/server/auth/routes";

const routes = createAuthRoutes();

export function POST(request: Request): Promise<Response> {
  return routes.signOut(request);
}
