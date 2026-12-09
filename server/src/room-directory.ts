import { DurableObject } from "cloudflare:workers";
import type { GameRoom } from "./index";

export type DirectoryPlayer = {
  id: number;
  name: string;
  isAI?: boolean;
  cpuProfile?: string;
};

interface DirectoryEnv {
  ROOM_DIRECTORY: DurableObjectNamespace<RoomDirectory>;
  GAME_ROOMS: DurableObjectNamespace<GameRoom>;
}

export class RoomDirectory extends DurableObject<DirectoryEnv> {
  private readonly rooms = this.ctx.storage;
  private readonly directoryEnv: DirectoryEnv;

  constructor(ctx: DurableObjectState, env: DirectoryEnv) {
    super(ctx, env);
    this.directoryEnv = env;
  }

  async listRooms(): Promise<Array<{ roomId: string; players: DirectoryPlayer[]; playerCount: number }>> {
    const entries = await this.rooms.list<{
      roomId: string;
      players: DirectoryPlayer[];
      started: boolean;
      finished: boolean;
      phase?: string;
      lastActivity: number;
    }>({ prefix: "room:" });
    const now = Date.now();
    const activeRooms: Array<{ roomId: string; players: DirectoryPlayer[]; playerCount: number }> = [];

    for (const entry of entries.values()) {
      if (entry.finished || entry.phase === "gameover") {
        await this.removeRoom(entry.roomId);
        continue;
      }
      if (now - entry.lastActivity >= 6 * 60 * 60 * 1000) {
        await this.removeRoom(entry.roomId);
        continue;
      }
      if (!entry.started) {
        continue;
      }

      try {
        const gameRoom = this.directoryEnv.GAME_ROOMS.getByName(entry.roomId);
        const status = await gameRoom.getStatus();
        if (
          !status ||
          status.finished ||
          status.phase === "gameover" ||
          (status.started && status.activeHumanCount === 0)
        ) {
          await this.removeRoom(entry.roomId);
          continue;
        }
        if (!status.started) {
          continue;
        }
      } catch (error) {
        console.error("Failed to check room status", entry.roomId, error);
        continue;
      }

      activeRooms.push({
        roomId: entry.roomId,
        players: entry.players,
        playerCount: entry.players.length,
      });
    }

    return activeRooms;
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
      phase?: string;
    },
  ): Promise<void> {
    const key = `room:${roomId}`;
    if (room.finished || room.phase === "gameover") {
      await this.removeRoom(roomId);
      return;
    }
    const existing = await this.rooms.get(key);
    if (!existing && !room.started) return;
    await this.rooms.put(key, {
      roomId,
      players: room.players.map(({ id, name }) => ({ id, name })),
      started: room.started,
      finished: room.finished ?? false,
      phase: room.phase,
      lastActivity: room.lastActivity,
    });
  }

  async removeRoom(roomId: string): Promise<void> {
    await this.rooms.delete(`room:${roomId}`);
  }
}
