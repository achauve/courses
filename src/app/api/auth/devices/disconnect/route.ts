import { createDeviceRoutes } from "@/server/auth/devices";

const routes = createDeviceRoutes();

export function POST(request: Request): Promise<Response> {
  return routes.disconnect(request);
}
