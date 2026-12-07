import { DurableObject } from "cloudflare:workers";
import { GameController } from "../../src/core/GameController.js";
import { MapGenerator } from "../../src/core/MapGenerator.js";
import { chooseStandardCpuAction } from "../../src/ai/StandardCpu.js";
import { GAME_CONFIG, UI_CONFIG } from "../../src/config/index.js";
import type { Player } from "../../src/models/Player.js";
import type { Territory } from "../../src/models/Territory.js";

const DIRECTORY_ID = "active-rooms";
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const CPU_ACTION_DELAY_MS = 350;
const CPU_ATTACK_DELAY_MS = UI_CONFIG.battleResultDisplayMs + 500;
const RULE_KEYS = [
  "greatPower",
  "latterBonusDice",
  "latterBonusDice2",
  "smallCountryBonus",
  "eightDiceAdjacentLimit",
  "eightDiceCountLimit",
];

type PlayerInfo = {
  id: number;
  name: string;
  isAI?: boolean;
  cpuProfile?: string;
};
type Actor =
  | { role: "player"; playerId: number }
  | { role: "spectator"; playerId: null };
type RoomState = {
  roomId: string;
  createdAt: number;
  lastActivity: number;
  players: PlayerInfo[];
  rules: Record<string, boolean | number>;
  started: boolean;
  finished: boolean;
  cpuStepAt?: number;
  actors: Record<string, Actor>;
  snapshot: ReturnType<GameController["createSnapshot"]> | null;
};

interface Env {
  GAME_ROOMS: DurableObjectNamespace<GameRoom>;
  ROOM_DIRECTORY: DurableObjectNamespace<RoomDirectory>;
  FRONTEND_ORIGINS?: string;
}

class HttpError extends Error {
  readonly publicMessage: string;

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(`DO_HTTP_ERROR:${status}:${message}`);
    this.name = "HttpError";
    this.publicMessage = message;
  }
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function corsHeaders(origin: string | null, env: Env): Headers {
  const headers = new Headers({ vary: "Origin" });
  if (origin && isAllowedOrigin(origin, env.FRONTEND_ORIGINS)) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
    headers.set(
      "access-control-allow-headers",
      "content-type, authorization",
    );
    headers.set("access-control-max-age", "86400");
  }
  return headers;
}

function isAllowedOrigin(origin: string, configuredOrigins = ""): boolean {
  try {
    const url = new URL(origin);
    return (
      url.origin === "https://17ramanujan29.github.io" ||
      (url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1")) ||
      (url.protocol === "https:" &&
        (url.hostname.endsWith(".pages.dev") ||
          url.hostname.endsWith(".workers.dev"))) ||
      configuredOrigins
        .split(",")
        .map((allowedOrigin) => allowedOrigin.trim())
        .some((allowedOrigin) => allowedOrigin === url.origin)
    );
  } catch {
    return false;
  }
}

function normalizePlayerName(value: unknown): string {
  if (typeof value !== "string") return "Player";
  const name = value.trim().slice(0, 16);
  return name || "Player";
}

function validatePlayerCapacity(playerCount: number): void {
  try {
    MapGenerator.getDimensions(
      playerCount * GAME_CONFIG.initialTerritoriesPerPlayer,
    );
  } catch (error) {
    if (error instanceof RangeError) {
      throw new HttpError("マップ容量を超える参加人数です。", 409);
    }
    throw error;
  }
}

function normalizeRules(value: unknown): Record<string, boolean | number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError("ルール設定が正しくありません。", 400);
  }
  const input = value as Record<string, unknown>;
  const rules: Record<string, boolean | number> = {};
  for (const key of RULE_KEYS) {
    if (input[key] !== undefined && typeof input[key] !== "boolean") {
      throw new HttpError("ルール設定が正しくありません。", 400);
    }
    rules[key] = input[key] === true;
  }
  for (const [key, min, max] of [
    ["greatPowerThreshold", 1, 36],
    ["smallCountryThreshold", 1, 36],
    ["eightDiceCountLimitValue", 1, 36],
  ] as const) {
    if (input[key] !== undefined) {
      const number = Number(input[key]);
      if (!Number.isInteger(number) || number < min || number > max) {
        throw new HttpError("ルール設定が正しくありません。", 400);
      }
      rules[key] = number;
    }
  }
  return rules;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 16_384) {
    throw new HttpError("リクエストが大きすぎます。", 413);
  }
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new HttpError("JSON形式のリクエストが必要です。", 400);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError("リクエスト形式が正しくありません。", 400);
  }
  return value as Record<string, unknown>;
}

function randomRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => String(byte % 10)).join("");
}

function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function hashToken(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function getRoomStub(env: Env, roomId: string) {
  return env.GAME_ROOMS.getByName(roomId);
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const segments = url.pathname.split("/").filter(Boolean);

  if (request.method === "GET" && url.pathname === "/api/rooms") {
    const directory = env.ROOM_DIRECTORY.getByName(DIRECTORY_ID);
    return jsonResponse({ rooms: await directory.listRooms() });
  }
  if (request.method === "GET" && url.pathname === "/health") {
    return jsonResponse({ status: "ok" });
  }

  if (request.method === "POST" && url.pathname === "/api/rooms") {
    const body = await readJson(request);
    const directory = env.ROOM_DIRECTORY.getByName(DIRECTORY_ID);
    let roomId = "";
    for (let attempt = 0; attempt < 5; attempt++) {
      roomId = randomRoomCode();
      if (await directory.reserveRoom(roomId)) break;
      roomId = "";
    }
    if (!roomId) {
      throw new HttpError("ルームを作成できませんでした。再度お試しください。", 503);
    }

    const token = randomToken();
    try {
      const room = getRoomStub(env, roomId);
      const host = await room.createRoom(
        roomId,
        normalizePlayerName(body.name),
        token,
      );
      await directory.updateRoom(roomId, host);
      return jsonResponse({ ...host, token }, 201);
    } catch (error) {
      await directory.removeRoom(roomId);
      throw error;
    }
  }

  if (
    request.method === "POST" &&
    segments.length === 4 &&
    segments[0] === "api" &&
    segments[1] === "rooms" &&
    ["join", "spectate"].includes(segments[3])
  ) {
    const roomId = segments[2];
    if (!/^[0-9]{6}$/.test(roomId)) {
      throw new HttpError("ルームコードを確認してください。", 400);
    }
    const body = segments[3] === "join" ? await readJson(request) : {};
    const room = getRoomStub(env, roomId);
    const token = randomToken();
    const result =
      segments[3] === "join"
        ? await room.joinRoom(normalizePlayerName(body.name), token)
        : await room.joinAsSpectator(token);
    if (result.started || segments[3] === "join") {
      const directory = env.ROOM_DIRECTORY.getByName(DIRECTORY_ID);
      await directory.updateRoom(roomId, result);
    }
    return jsonResponse({ ...result, token }, 201);
  }

  if (
    segments.length === 4 &&
    segments[0] === "api" &&
    segments[1] === "rooms" &&
    segments[3] === "ws"
  ) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      throw new HttpError("WebSocket接続が必要です。", 426);
    }
    const origin = request.headers.get("origin");
    if (origin && !isAllowedOrigin(origin, env.FRONTEND_ORIGINS)) {
      throw new HttpError("許可されていない接続元です。", 403);
    }
    const roomId = segments[2];
    if (!/^[0-9]{6}$/.test(roomId)) {
      throw new HttpError("ルームコードを確認してください。", 400);
    }
    return getRoomStub(env, roomId).fetch(request);
  }

  throw new HttpError("APIが見つかりません。", 404);
}

export class RoomDirectory extends DurableObject<Env> {
  private readonly rooms = this.ctx.storage;

  async listRooms(): Promise<
    Array<{ roomId: string; players: PlayerInfo[]; playerCount: number }>
  > {
    const entries = await this.rooms.list<{
      roomId: string;
      players: PlayerInfo[];
      started: boolean;
      finished: boolean;
      lastActivity: number;
    }>({ prefix: "room:" });
    const now = Date.now();
    const active = Array.from(entries.values())
      .filter(
        (room) =>
          room.started &&
          !room.finished &&
          now - room.lastActivity < ROOM_TTL_MS,
      )
      .map((room) => ({
        roomId: room.roomId,
        players: room.players,
        playerCount: room.players.length,
      }));
    return active;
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
    room: Pick<RoomState, "players" | "started" | "lastActivity"> & {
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

export class MyDurableObject extends DurableObject<Env> {
  async sayHello(name: string): Promise<string> {
    return `Hello, ${name}!`;
  }
}

export class GameRoom extends DurableObject<Env> {
  private roomState: RoomState | null = null;
  private game: GameController | null = null;
  private readonly directory: DurableObjectStub<RoomDirectory>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.directory = env.ROOM_DIRECTORY.getByName(DIRECTORY_ID);
  }

  private async loadState(): Promise<RoomState> {
    if (this.roomState) return this.roomState;
    const state = await this.ctx.storage.get<RoomState>("room-state");
    if (!state) throw new HttpError("ルームが見つかりません。", 404);
    this.roomState = state;
    if (state.snapshot) {
      this.game = new GameController({ resolveBattlesImmediately: true });
      this.game.applySnapshot(state.snapshot);
      this.setGameEvents();
    }
    return state;
  }

  private async saveState(): Promise<void> {
    if (!this.roomState) return;
    this.roomState.lastActivity = Date.now();
    if (this.game) {
      this.roomState.snapshot = this.game.createSnapshot();
      this.roomState.finished = this.game.phase === "gameover";
    }
    await this.ctx.storage.put("room-state", this.roomState);
    await this.ctx.storage.setAlarm(
      Math.min(
        this.roomState.lastActivity + ROOM_TTL_MS,
        this.roomState.cpuStepAt ?? Number.POSITIVE_INFINITY,
      ),
    );
  }

  private async updateDirectory(): Promise<void> {
    if (!this.roomState) return;
    await this.directory.updateRoom(this.roomState.roomId, this.roomState);
  }

  private metadata(): {
    roomId: string;
    players: PlayerInfo[];
    started: boolean;
    lastActivity: number;
  } {
    const state = this.roomState!;
    return {
      roomId: state.roomId,
      players: state.players,
      started: state.started,
      lastActivity: state.lastActivity,
    };
  }

  async createRoom(
    roomId: string,
    name: string,
    token: string,
  ): Promise<{ roomId: string; players: PlayerInfo[]; started: boolean; lastActivity: number }> {
    if (this.roomState || (await this.ctx.storage.get("room-state"))) {
      throw new HttpError("ルームコードが重複しました。", 409);
    }
    this.roomState = {
      roomId,
      createdAt: Date.now(),
      lastActivity: Date.now(),
      players: [{ id: 0, name }],
      rules: {},
      started: false,
      finished: false,
      actors: { [await hashToken(token)]: { role: "player", playerId: 0 } },
      snapshot: null,
    };
    await this.saveState();
    return this.metadata();
  }

  async joinRoom(
    name: string,
    token: string,
  ): Promise<{
    roomId: string;
    players: PlayerInfo[];
    playerId: number;
    started: boolean;
    lastActivity: number;
  }> {
    const state = await this.loadState();
    if (state.started) throw new HttpError("ゲーム開始後は参加できません。", 409);
    validatePlayerCapacity(state.players.length + 1);
    const playerId = state.players.length;
    state.players.push({ id: playerId, name });
    state.actors[await hashToken(token)] = { role: "player", playerId };
    await this.saveState();
    await this.updateDirectory();
    this.broadcastLobbyState();
    return { ...this.metadata(), playerId };
  }

  async joinAsSpectator(token: string): Promise<{
    roomId: string;
    players: PlayerInfo[];
    started: boolean;
    lastActivity: number;
  }> {
    const state = await this.loadState();
    if (!state.started || state.finished || !state.snapshot) {
      throw new HttpError("このルームでは観戦できません。", 409);
    }
    state.actors[await hashToken(token)] = {
      role: "spectator",
      playerId: null,
    };
    await this.saveState();
    return this.metadata();
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      throw new HttpError("WebSocket接続が必要です。", 426);
    }
    await this.loadState();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ authenticated: false });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    socket: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    try {
      const text =
        typeof message === "string"
          ? message
          : new TextDecoder().decode(message);
      if (text.length > 16_384) {
        throw new HttpError("メッセージが大きすぎます。", 413);
      }
      let payload: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("invalid");
        }
        payload = parsed as Record<string, unknown>;
      } catch {
        throw new HttpError("メッセージ形式が正しくありません。", 400);
      }

      const state = await this.loadState();
      const attachment = (socket.deserializeAttachment() || {}) as {
        authenticated?: boolean;
        actor?: Actor;
        actorKey?: string;
      };
      if (!attachment.authenticated) {
        if (payload.type !== "authenticate" || typeof payload.token !== "string") {
          throw new HttpError("認証が必要です。", 401);
        }
        const actorKey = await hashToken(payload.token);
        const actor = state.actors[actorKey];
        if (!actor) throw new HttpError("認証に失敗しました。", 401);
        socket.serializeAttachment({ authenticated: true, actor, actorKey });
        this.send(socket, {
          type: "session",
          roomId: state.roomId,
          role: actor.role,
          playerId: actor.playerId,
          players: state.players,
          rules: state.rules,
          gameStarted: state.started,
          snapshot: state.snapshot,
        });
        return;
      }

      const actor = attachment.actor!;
      if (payload.type === "leave") {
        if (!attachment.actorKey) {
          throw new HttpError("セッション情報がありません。", 401);
        }
        await this.leaveRoom(socket, attachment.actorKey);
        return;
      }

      if (payload.type === "set-rules") {
        if (actor.role !== "player" || actor.playerId !== 0 || state.started) {
          throw new HttpError("ルールを変更できません。", 403);
        }
        state.rules = normalizeRules(payload.rules);
        await this.saveState();
        await this.updateDirectory();
        this.broadcastLobbyState();
        return;
      }

      if (payload.type === "start-game") {
        if (actor.role !== "player" || actor.playerId !== 0 || state.started) {
          throw new HttpError("ゲームを開始できません。", 403);
        }
        if (state.players.length < 2) {
          throw new HttpError("ゲーム開始には2人以上の参加者が必要です。", 409);
        }
        this.game = new GameController({ resolveBattlesImmediately: true });
        this.setGameEvents();
        this.game.startGame(
          state.players.length,
          state.rules,
          state.players.map((player) => player.name),
          state.players.map((player) => ({
            isAI: player.isAI || false,
            cpuProfile: player.cpuProfile || "standard",
          })),
        );
        state.started = true;
        await this.saveState();
        await this.updateDirectory();
        this.broadcast({
          type: "game-start",
          snapshot: state.snapshot,
          players: state.players,
        });
        return;
      }

      if (payload.type === "end-game") {
        if (
          actor.role !== "player" ||
          !state.started ||
          !this.game ||
          this.game.phase !== "playing"
        ) {
          throw new HttpError("試合を終了できません。", 409);
        }
        this.game.phase = "gameover";
        await this.saveState();
        await this.updateDirectory();
        this.broadcast({
          type: "game-ended",
          snapshot: state.snapshot,
        });
        return;
      }

      if (payload.type !== "action-request") {
        if (payload.type === "add-cpu" || payload.type === "remove-cpu") {
          if (actor.role !== "player" || actor.playerId !== 0 || state.started) {
            throw new HttpError("CPUを変更できません。", 403);
          }
          if (payload.type === "add-cpu") {
            validatePlayerCapacity(state.players.length + 1);
            const cpuNumber =
              state.players.filter((player) => player.isAI).length + 1;
            state.players.push({
              id: state.players.length,
              name: `CPU ${cpuNumber}`,
              isAI: true,
              cpuProfile: "standard",
            });
          } else {
            const cpuIndex = state.players.findLastIndex((player) => player.isAI);
            if (cpuIndex < 0) {
              throw new HttpError("削除できるCPUがいません。", 409);
            }
            state.players.splice(cpuIndex, 1);
            state.players.forEach((player, index) => {
              player.id = index;
            });
            for (const [key, currentActor] of Object.entries(state.actors)) {
              if (
                currentActor.role === "player" &&
                currentActor.playerId > cpuIndex
              ) {
                state.actors[key] = {
                  role: "player",
                  playerId: currentActor.playerId - 1,
                };
              }
            }
          }
          await this.saveState();
          await this.updateDirectory();
          this.broadcastLobbyState();
          return;
        }
      }

      if (payload.type !== "action-request") {
        throw new HttpError("未対応のメッセージです。", 400);
      }
      if (actor.role !== "player") {
        throw new HttpError("観戦者はゲームを操作できません。", 403);
      }
      if (!state.started || !this.game || this.game.phase !== "playing") {
        throw new HttpError("現在は操作できません。", 409);
      }
      if (this.game.currentPlayerIndex !== actor.playerId) {
        throw new HttpError("自分のターンではありません。", 403);
      }

      if (payload.action === "territory-click") {
        if (
          !Number.isInteger(payload.territoryId) ||
          (payload.territoryId as number) < 0 ||
          (payload.territoryId as number) >= this.game.territories.length
        ) {
          throw new HttpError("領土IDが正しくありません。", 400);
        }
        this.game.handleTerritoryClick(payload.territoryId as number);
      } else if (payload.action === "end-turn") {
        this.game.endTurn();
      } else {
        throw new HttpError("未対応の操作です。", 400);
      }
      this.scheduleCpuTurn();
      await this.saveState();
      await this.updateDirectory();
      this.broadcast({
        type: "state-sync",
        snapshot: state.snapshot,
      });
    } catch (error) {
      this.send(socket, {
        type: "error",
        message:
          error instanceof HttpError
            ? error.publicMessage
            : error instanceof Error
              ? error.message
              : "リクエストを処理できませんでした。",
      });
    }
  }

  webSocketClose(socket: WebSocket): void {
    try {
      socket.close();
    } catch (error) {
      console.error("Failed to close room socket", error);
    }
  }

  private async leaveRoom(
    socket: WebSocket,
    actorKey: string,
  ): Promise<void> {
    const state = await this.loadState();
    const actor = state.actors[actorKey];
    if (!actor) {
      socket.close(1000, "ルームから退出しました。");
      return;
    }
    delete state.actors[actorKey];

    if (actor.role === "player" && !state.started) {
      state.players.splice(actor.playerId, 1);
      state.players.forEach((player, index) => {
        player.id = index;
      });
      for (const [key, currentActor] of Object.entries(state.actors)) {
        if (
          currentActor.role === "player" &&
          currentActor.playerId > actor.playerId
        ) {
          state.actors[key] = {
            role: "player",
            playerId: currentActor.playerId - 1,
          };
        }
      }
    }

    for (const currentSocket of this.ctx.getWebSockets()) {
      const attachment = (currentSocket.deserializeAttachment() || {}) as {
        actorKey?: string;
      };
      if (!attachment.actorKey) continue;

      const currentActor = state.actors[attachment.actorKey];
      if (!currentActor) {
        currentSocket.serializeAttachment({ authenticated: false });
        currentSocket.close(1000, "ルームから退出しました。");
        continue;
      }
      currentSocket.serializeAttachment({
        authenticated: true,
        actor: currentActor,
        actorKey: attachment.actorKey,
      });
    }

    await this.saveState();
    await this.updateDirectory();
    if (actor.role === "player" && !state.started) {
      this.broadcastLobbyState(socket);
    }
    socket.close(1000, "ルームから退出しました。");
  }

  webSocketError(socket: WebSocket, error: unknown): void {
    console.error("Room WebSocket error", error);
    try {
      socket.close(1011, "接続エラー");
    } catch (closeError) {
      console.error("Failed to close errored room socket", closeError);
    }
  }

  async alarm(): Promise<void> {
    const state = await this.loadState();
    if (Date.now() - state.lastActivity < ROOM_TTL_MS) {
      if (state.cpuStepAt && state.cpuStepAt <= Date.now()) {
        delete state.cpuStepAt;
        this.runCpuStep();
        await this.saveState();
        await this.updateDirectory();
        this.broadcast({
          type: "state-sync",
          snapshot: state.snapshot,
        });
        return;
      }
      await this.ctx.storage.setAlarm(
        Math.min(
          state.lastActivity + ROOM_TTL_MS,
          state.cpuStepAt ?? Number.POSITIVE_INFINITY,
        ),
      );
      return;
    }
    await this.directory.removeRoom(state.roomId);
    await this.ctx.storage.deleteAll();
    this.roomState = null;
    this.game = null;
  }

  private broadcast(message: unknown): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = (socket.deserializeAttachment() || {}) as {
        authenticated?: boolean;
      };
      if (attachment.authenticated) this.send(socket, message);
    }
  }

  private broadcastLobbyState(excludeSocket?: WebSocket): void {
    const state = this.roomState;
    if (!state) return;
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excludeSocket) continue;
      const attachment = (socket.deserializeAttachment() || {}) as {
        authenticated?: boolean;
        actor?: Actor;
        actorKey?: string;
      };
      if (!attachment.authenticated || !attachment.actor) continue;
      const actor = attachment.actorKey
        ? state.actors[attachment.actorKey]
        : attachment.actor;
      if (!actor) continue;
      socket.serializeAttachment({
        authenticated: true,
        actor,
        actorKey: attachment.actorKey,
      });
      this.send(socket, {
        type: "lobby-state",
        players: state.players,
        rules: state.rules,
        role: actor.role,
        playerId: actor.playerId,
      });
    }
  }

  private send(socket: WebSocket, message: unknown): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
  }

  private scheduleCpuTurn(delayMs = CPU_ACTION_DELAY_MS): void {
    if (!this.roomState || !this.game) return;
    const currentPlayer = this.game.players[this.game.currentPlayerIndex];
    if (this.game.phase === "playing" && currentPlayer?.isAI) {
      this.roomState.cpuStepAt = Date.now() + delayMs;
    } else {
      delete this.roomState.cpuStepAt;
    }
  }

  private runCpuStep(): void {
    if (!this.game || this.game.phase !== "playing") return;
    const player = this.game.players[this.game.currentPlayerIndex];
    if (!player?.isAI) return;

    const action = chooseStandardCpuAction(this.game, player.id);
    if (action.type === "attack") {
      this.game.initiateBattle(
        this.game.territories[action.sourceTerritoryId],
        this.game.territories[action.targetTerritoryId],
      );
      this.scheduleCpuTurn(CPU_ATTACK_DELAY_MS);
    } else {
      this.game.endTurn();
      this.scheduleCpuTurn();
    }
  }

  private setGameEvents(): void {
    if (!this.game) return;
    this.game.onBattleStart = (
      source: Territory,
      target: Territory,
      attacker: Player,
      defender: Player,
    ) => {
      this.broadcast({
        type: "battle-start",
        source: source.serialize(),
        target: target.serialize(),
        attacker: attacker.serialize(),
        defender: defender.serialize(),
      });
    };
    this.game.onBattleEnd = (
      attackerScore: number,
      defenderScore: number,
      resultType: string,
    ) => {
      this.broadcast({
        type: "battle-end",
        attackerScore,
        defenderScore,
        resultType,
      });
    };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("origin");
    const headers = corsHeaders(origin, env);
    if (request.method === "OPTIONS") {
      if (origin && !isAllowedOrigin(origin, env.FRONTEND_ORIGINS)) {
        return jsonResponse({ error: "許可されていない接続元です。" }, 403);
      }
      return new Response(null, { status: 204, headers });
    }

    try {
      const response = await handleApi(request, env);
      if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
        return response;
      }
      const responseHeaders = new Headers(response.headers);
      headers.forEach((value, key) => responseHeaders.set(key, value));
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    } catch (error) {
      const remoteError =
        error instanceof Error
          ? error.message.match(/^DO_HTTP_ERROR:(\d+):(.*)$/s)
          : null;
      if (error instanceof HttpError) {
        return jsonResponse(
          { error: error.publicMessage },
          error.status,
          Object.fromEntries(headers),
        );
      }
      if (remoteError) {
        return jsonResponse(
          { error: remoteError[2] },
          Number(remoteError[1]),
          Object.fromEntries(headers),
        );
      }
      if (
        error instanceof Error &&
        error.name === "HttpError" &&
        "status" in error &&
        typeof error.status === "number"
      ) {
        return jsonResponse(
          { error: error.message },
          error.status,
          Object.fromEntries(headers),
        );
      }
      console.error("API request failed", error);
      return jsonResponse(
        { error: "サーバー内部でエラーが発生しました。" },
        500,
        Object.fromEntries(headers),
      );
    }
  },
} satisfies ExportedHandler<Env>;
