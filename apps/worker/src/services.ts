import { parseCommunityServices, type CommunityServices } from "@ember/protocol/services";
import { credentialsOf } from "./auth";
import { jsonBodyOf } from "./bodies";
import type { Env } from "./env";
import { workspace } from "./workspace";

// `GET` and `PUT /api/account/services`: the community's services, which administrators list in
// Community settings, apart from Ember's routes. Members are given them with their sidebar.

const problem = (status: number, message: string) => Response.json({ error: message }, { status });

const NOT_SIGNED_IN = "Not signed in";
const SERVICES_FORBIDDEN = "Only administrators can change the community's services";

/** The routes for `pathname` and `method`, or null when it isn't one of them. */
export function servicesRoute(request: Request, env: Env, pathname: string): (() => Promise<Response>) | null {
  if (pathname !== "/api/account/services") return null;
  if (request.method === "GET") return () => communityServices(request, env);
  if (request.method === "PUT") return () => setCommunityServices(request, env);
  return null;
}

/** The services, with the invitation, for administrators. */
async function communityServices(request: Request, env: Env): Promise<Response> {
  const credentials = await credentialsOf(request, env);
  const services = credentials && (await workspace(env).communityServices(credentials));
  if (!services) return problem(401, NOT_SIGNED_IN);
  if (services === "forbidden") return problem(403, SERVICES_FORBIDDEN);
  return Response.json(services satisfies CommunityServices, { headers: { "Cache-Control": "no-store" } });
}

/** `{ services, invitation }`: keeps them in place of those there were, for administrators, answering them as kept. 422 for anything `parseCommunityServices` refuses. */
async function setCommunityServices(request: Request, env: Env): Promise<Response> {
  const credentials = await credentialsOf(request, env);
  if (!credentials) return problem(401, NOT_SIGNED_IN);
  const administrator = await workspace(env).canAdminister(credentials);
  if (administrator === null) return problem(401, NOT_SIGNED_IN);
  if (!administrator) return problem(403, SERVICES_FORBIDDEN);
  const services = parseCommunityServices(await jsonBodyOf(request));
  if (typeof services === "string") return problem(422, services);
  const kept = await workspace(env).setCommunityServices(credentials, services);
  if (!kept) return problem(401, NOT_SIGNED_IN);
  if (kept === "forbidden") return problem(403, SERVICES_FORBIDDEN);
  return Response.json(kept satisfies CommunityServices, { headers: { "Cache-Control": "no-store" } });
}
