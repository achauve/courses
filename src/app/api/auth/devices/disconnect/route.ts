import { createDeviceRoutes } from "@/server/auth/devices";

const routes = createDeviceRoutes();

/** Seconds: past it, the host stops the function. */
export const maxDuration = 60;

export function POST(request: Request): Promise<Response> {
  return routes.disconnect(request);
}
