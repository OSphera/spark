import { isRoomId, type RoomId } from "@ember/protocol";
import { NOT_IN_ROOM, parseRoomOwnersChange, type RoomOwners } from "@ember/protocol/room-owners";
import { credentialsOf } from "./auth";
import { jsonBodyOf } from "./bodies";
import type { Env } from "./env";
import { workspace } from "./workspace";

// `GET` and `PUT /api/rooms/<id>/owners`: a room's co-owners (OSphera/spark#26), apart from Ember's routes.

const problem = (status: number, message: string) => Response.json({ error: message }, { status });

const ROOM_NOT_FOUND = "Room not found or inaccessible";

/** The routes for `pathname` and `method`, or null when it isn't one of them. */
export function roomOwnersRoute(request: Request, env: Env, pathname: string): (() => Promise<Response>) | null {
  const match = pathname.match(/^\/api\/rooms\/([^/]+)\/owners$/);
  if (!match) return null;
  const roomId = match[1]!;
  if (request.method === "GET") return () => (isRoomId(roomId) ? roomOwners(request, env, roomId) : Promise.resolve(problem(404, ROOM_NOT_FOUND)));
  if (request.method === "PUT") return () => (isRoomId(roomId) ? setRoomOwners(request, env, roomId) : Promise.resolve(problem(404, ROOM_NOT_FOUND)));
  return null;
}

/** A room's owners, for anyone in it, with whether they can change who they are. */
async function roomOwners(request: Request, env: Env, roomId: RoomId): Promise<Response> {
  const credentials = await credentialsOf(request, env);
  const owners = credentials && (await workspace(env).roomOwners(credentials, roomId));
  if (!owners) return problem(401, "Not signed in");
  return owners === "not found" ? problem(404, ROOM_NOT_FOUND) : Response.json(owners satisfies RoomOwners);
}

/**
 * `{ owners }`: makes those the room's co-owners, and nobody else, for whoever can change the room,
 * answering its owners then. 403 for anyone else, and 422 naming anyone who isn't a person in the room.
 */
async function setRoomOwners(request: Request, env: Env, roomId: RoomId): Promise<Response> {
  const credentials = await credentialsOf(request, env);
  if (!credentials) return problem(401, "Not signed in");
  const change = parseRoomOwnersChange(await jsonBodyOf(request));
  if (typeof change === "string") return problem(422, change);
  const owners = await workspace(env).setRoomOwners(credentials, roomId, change.owners);
  if (owners === null) return problem(401, "Not signed in");
  if (owners === "not found") return problem(404, ROOM_NOT_FOUND);
  if (owners === "forbidden") return problem(403, "Only administrators, the room's creator and its co-stewards can change its co-stewards.");
  if (Array.isArray(owners)) return Response.json({ error: NOT_IN_ROOM, refused: owners }, { status: 422 });
  return Response.json(owners satisfies RoomOwners);
}
