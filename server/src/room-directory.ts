import { DurableObject } from "cloudflare:workers";

export type DirectoryPlayer = {
  id: number;
  name: string;
  isAI?: boolean;
  cpuProfile?: string;
};

interface DirectoryEnv {
  ROOM_DIRECTORY: DurableObjectNamespace<RoomDirectory>; 
}

export class RoomDirectory extends DurableObject<DirectoryEnv> {
  private readonly rooms = this.ctx.storage;

  async listRooms(): Promise<Array<{ roomId: string; players: DirectoryPlayer[]; playerCount: number }>> {
    const entries = await this.rooms.list<{
      roomId: string;
      players: DirectoryPlayer[];
      started: boolean;
      finished: boolean;
      lastActivity: number;
    }>({ prefix: "room:" });
    const now = Date.now();
    return Array.from(entries.values())
      .filter((room) => room.started && !room.finished && now - room.lastActivity < 6 * 60 * 60 * 1000)
      .map((room) => ({
        roomId: room.roomId,
        players: room.players,
        playerCount: room.players.length,
      }));
  }

  async reserveRoom(roomId: string): Promise<boolean> {
    const key = `room:${roomId}`;
    if (await this.rooms.get(key)) return false;
    await this.rooms.put(key, {
      roomId,
      players: [],
      started: false,
      finished: false,
      lastActivity: Date.now(),
    });
    return true;
  }

  async updateRoom(
    roomId: string,
    room: {
      players: DirectoryPlayer[];
      started: boolean;
      lastActivity: number;
      finished?: boolean;
    },
  ): Promise<void> {
    const key = `room:${roomId}`;
    if (!(await this.rooms.get(key))) return;
    await this.rooms.put(key, {
      roomId,
      players: room.players.map(({ id, name }) => ({ id, name })),
      started: room.started,
      finished: room.finished ?? false,
      lastActivity: room.lastActivity,
    });
  }

  async removeRoom(roomId: string): Promise<void> {
    await this.rooms.delete(`room:${roomId}`);
  }
}
