import type { FakeSocket } from "./fake-socket";
import type { TestSocket } from "./fixtures";

export type Room = { roomId: string; online: number };
export type Member = { id: string; roomId: string; name: string };
/** A score and a revision the server sends as decimal strings */
export type Player = { id: string; score: string | null; revision: string };
export type RoomEvent = { type: "snapshot" | "change"; room: Room };

/** Only for the listener types, never called: the fake socket builds the listeners the specs use */
const describeListeners = (socket: TestSocket) => ({
  /** Every message is the whole state of one room */
  onRoom: socket.createListener<Room>()({ topic: "rooms/:roomId" }),
  /** Every message is the state of one room, or `null` for a room that does not exist */
  onRoomState: socket.createListener<Room | null>()({ topic: "rooms/:roomId/state" }),
  /** Every message is the list of a room's members, which come without their room */
  onMembers: socket.createListener<Omit<Member, "roomId">[]>()({ topic: "rooms/:roomId/members" }),
  /** One stream per room that carries the room first and its changes after it */
  onRoomStream: socket.createListener<RoomEvent>()({ topic: "rooms/:roomId/stream" }),
  onPlayers: socket.createListener<Player[]>()({ topic: "players/snapshot" }),
  onPlayerChanged: socket.createListener<Player>()({ topic: "players/changed" }),
});

export type RoomListeners = ReturnType<typeof describeListeners>;

export const createRoomListeners = (socket: FakeSocket) => ({
  onRoom: socket.createListener<RoomListeners["onRoom"]>("rooms/:roomId"),
  onRoomState: socket.createListener<RoomListeners["onRoomState"]>("rooms/:roomId/state"),
  onMembers: socket.createListener<RoomListeners["onMembers"]>("rooms/:roomId/members"),
  onRoomStream: socket.createListener<RoomListeners["onRoomStream"]>("rooms/:roomId/stream"),
  onPlayers: socket.createListener<RoomListeners["onPlayers"]>("players/snapshot"),
  onPlayerChanged: socket.createListener<RoomListeners["onPlayerChanged"]>("players/changed"),
});

export const byRoom = { roomId: { eq: (roomId: string) => ({ params: { roomId } }) } };

export const createRoom = (roomId: string, online = 1): Room => ({ roomId, online });

export const createPlayer = (id: string, score: string | null, revision = "1"): Player => ({ id, score, revision });
