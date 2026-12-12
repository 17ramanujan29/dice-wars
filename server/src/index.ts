import { DurableObject } from "cloudflare:workers";
import { GameController } from "../../src/core/GameController.js";
import { chooseStandardCpuAction } from "../../src/ai/StandardCpu.js";
import { UI_CONFIG } from "../../src/config/index.js";
import type { Player } from "../../src/models/Player.js";
import type { Territory } from "../../src/models/Territory.js";
import { HttpError, corsHeaders, isAllowedOrigin, jsonResponse, readJson } from "./http.js";
import { normalizeRules, validatePlayerCapacity } from "./rules.js";
import { RoomDirectory } from "./room-directory.js";

export { RoomDirectory };

const DIRECTORY_ID = "active-rooms";
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const DISCONNECT_GRACE_MS = 30_000;
const CPU_ACTION_DELAY_MS = 350;
const CPU_TURN_CHANGE_DELAY_MS = UI_CONFIG.turnChangeDisplayMs;
const CPU_ATTACK_DELAY_MS = UI_CONFIG.battleResultDisplayMs + 500;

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
  cpuPaused?: boolean;
  cpuPendingBattle?: { sourceId: number; targetId: number };
  disconnectedActors?: Record<string, number>;
  actors: Record<string, Actor>;
  snapshot: ReturnType<GameController["createSnapshot"]> | null;
};

interface Env {
  GAME_ROOMS: DurableObjectNamespace<GameRoom>;
  ROOM_DIRECTORY: DurableObjectNamespace<RoomDirectory>;
  FRONTEND_ORIGINS?: string;
}

function normalizePlayerName(value: unknown, fallback = "Player"): string {
  if (typeof value !== "string") return fallback;
  const name = value.trim().slice(0, 16);
  return name || fallback;
}

function createRandomTurnOrder(playerCount: number): number[] {
  const turnOrder = Array.from({ length: playerCount }, (_, id) => id);
  for (let i = turnOrder.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [turnOrder[i], turnOrder[j]] = [turnOrder[j], turnOrder[i]];
  }
  const unchanged = turnOrder.every((id, index) => id === index);
  if (unchanged && turnOrder.length > 1) {
    turnOrder.push(turnOrder.shift()!);
  }
  return turnOrder;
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

  if (request.method === "GET" && /^\/api\/rooms\/\d{6}\/status$/.test(url.pathname)) {
    const roomId = url.pathname.split("/")[3];
    const room = env.GAME_ROOMS.getByName(roomId);
    const status = await room.getStatus();
    if (!status) throw new HttpError("ルームが見つかりません。", 404);
    return jsonResponse(status);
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
        normalizePlayerName(body.name, "Player1"),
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
        ? await room.joinRoom(
            typeof body.name === "string" ? body.name : "",
            token,
          )
        : await room.joinAsSpectator(token);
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
    state.disconnectedActors ||= {};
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
        ...Object.values(this.roomState.disconnectedActors ?? {}),
      ),
    );
  }

  private async updateDirectory(): Promise<void> {
    if (!this.roomState) return;
    await this.directory.updateRoom(this.roomState.roomId, {
      ...this.roomState,
      phase: this.game?.phase ?? this.roomState.snapshot?.phase,
    });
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
      disconnectedActors: {},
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
    state.players.push({
      id: playerId,
      name: normalizePlayerName(name, `Player${playerId + 1}`),
    });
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
        if (state.disconnectedActors?.[actorKey] !== undefined) {
          delete state.disconnectedActors[actorKey];
          await this.saveState();
        }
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
        if (state.finished && state.snapshot) {
          this.send(socket, {
            type: "game-ended",
            snapshot: state.snapshot,
          });
        }
        return;
      }

      const actor = attachment.actor!;
      if (payload.type === "sync-state") {
        if (!state.started || !state.snapshot) {
          throw new HttpError("ゲーム状態を取得できません。", 409);
        }
        this.send(socket, {
          type: "state-refresh",
          snapshot: state.snapshot,
        });
        return;
      }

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
          createRandomTurnOrder(state.players.length),
        );
        state.started = true;
        this.scheduleCpuTurn(CPU_ACTION_DELAY_MS + CPU_TURN_CHANGE_DELAY_MS);
        await this.saveState();
        await this.updateDirectory();
        this.broadcast({
          type: "game-start",
          snapshot: state.snapshot,
          players: state.players,
        });
        return;
      }

      if (payload.type === "cpu-pause") {
        if (actor.role !== "player" || !state.started) {
          throw new HttpError("CPUを停止できません。", 409);
        }
        state.cpuPaused = true;
        delete state.cpuStepAt;
        await this.saveState();
        await this.updateDirectory();
        return;
      }

      if (payload.type === "cpu-resume") {
        if (actor.role !== "player" || !state.started) {
          throw new HttpError("CPUを再開できません。", 409);
        }
        state.cpuPaused = false;
        this.scheduleCpuTurn(CPU_ACTION_DELAY_MS);
        await this.saveState();
        await this.updateDirectory();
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
    const attachment = (socket.deserializeAttachment() || {}) as {
      actorKey?: string;
    };
    if (attachment.actorKey) {
      if (this.hasAuthenticatedConnection(attachment.actorKey, socket)) return;
      void this.scheduleActorDisconnect(attachment.actorKey).catch((error) => {
        console.error("Failed to schedule disconnected player cleanup", error);
      });
      return;
    }
    try {
      socket.close();
    } catch (error) {
      console.error("Failed to close room socket", error);
    }
  }

  private async scheduleActorDisconnect(actorKey: string): Promise<void> {
    const state = await this.loadState();
    if (
      !state.actors[actorKey] ||
      this.hasAuthenticatedConnection(actorKey)
    ) {
      return;
    }
    state.disconnectedActors ??= {};
    state.disconnectedActors[actorKey] = Date.now() + DISCONNECT_GRACE_MS;
    await this.saveState();
  }

  private hasAuthenticatedConnection(
    actorKey: string,
    excludedSocket?: WebSocket,
  ): boolean {
    return this.ctx.getWebSockets().some((currentSocket) => {
      if (
        currentSocket === excludedSocket ||
        currentSocket.readyState !== WebSocket.OPEN
      ) {
        return false;
      }
      const attachment = (currentSocket.deserializeAttachment() || {}) as {
        actorKey?: string;
        authenticated?: boolean;
      };
      return attachment.authenticated && attachment.actorKey === actorKey;
    });
  }

  private async leaveRoom(
    socket: WebSocket | null,
    actorKey: string,
  ): Promise<void> {
    const state = await this.loadState();
    const hadDisconnectDeadline =
      state.disconnectedActors?.[actorKey] !== undefined;
    delete state.disconnectedActors?.[actorKey];
    const actor = state.actors[actorKey];
    if (!actor) {
      if (hadDisconnectDeadline) await this.saveState();
      socket?.close(1000, "ルームから退出しました。");
      return;
    }
    delete state.actors[actorKey];

    const remainingPlayers = Object.values(state.actors).filter(
      (currentActor) => currentActor.role === "player",
    );
    if (actor.role === "player" && state.started && !state.finished) {
      if (this.game) {
        this.game.phase = "gameover";
      } else if (state.snapshot) {
        state.snapshot = { ...state.snapshot, phase: "gameover" };
      }
      state.finished = true;
      await this.saveState();
      await this.updateDirectory();
      this.broadcast({
        type: "game-ended",
        snapshot: state.snapshot,
      });
      socket?.close(
        1000,
        "プレイヤーが退出したためオンライン試合が終了しました。",
      );
      if (remainingPlayers.length === 0) {
        await this.removeRoom(
          state,
          "対戦に参加しているプレイヤーが退出したためルームを終了しました。",
        );
      }
      return;
    }

    if (remainingPlayers.length === 0) {
      state.finished = true;
      if (this.game) this.game.phase = "gameover";
      await this.saveState();
      await this.removeRoom(
        state,
        "対戦に参加しているプレイヤーが退出したためルームを終了しました。",
      );
      return;
    }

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
      this.broadcastLobbyState(socket ?? undefined);
    }
    socket?.close(1000, "ルームから退出しました。");
  }

  private async removeRoom(state: RoomState, reason: string): Promise<void> {
    await this.directory.removeRoom(state.roomId);
    await this.ctx.storage.deleteAll();
    for (const currentSocket of this.ctx.getWebSockets()) {
      currentSocket.serializeAttachment({ authenticated: false });
      currentSocket.close(1000, reason);
    }
    this.roomState = null;
    this.game = null;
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
    const now = Date.now();
    const expiredActors = Object.entries(state.disconnectedActors ?? {})
      .filter(([, deadline]) => deadline <= now)
      .map(([actorKey]) => actorKey);
    for (const actorKey of expiredActors) {
      await this.leaveRoom(null, actorKey);
      if (!this.roomState) return;
    }

    const currentState = this.roomState;
    if (currentState && Date.now() - currentState.lastActivity < ROOM_TTL_MS) {
      if (currentState.cpuStepAt && currentState.cpuStepAt <= Date.now()) {
        delete currentState.cpuStepAt;
        this.runCpuStep();
        await this.saveState();
        await this.updateDirectory();
        this.broadcast({
          type: "state-sync",
          snapshot: currentState.snapshot,
        });
        return;
      }
      await this.ctx.storage.setAlarm(
        Math.min(
          currentState.lastActivity + ROOM_TTL_MS,
          currentState.cpuStepAt ?? Number.POSITIVE_INFINITY,
          ...Object.values(currentState.disconnectedActors ?? {}),
        ),
      );
      return;
    }
    if (!currentState) return;
    await this.directory.removeRoom(currentState.roomId);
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

  async getStatus(): Promise<{ started: boolean; finished: boolean; phase: string; activeHumanCount: number } | null> {
    try {
      const state = await this.loadState();
      const activeHumanIds = new Set<number>();
      for (const socket of this.ctx.getWebSockets()) {
        const attachment = (socket.deserializeAttachment() || {}) as {
          authenticated?: boolean;
          actor?: { role: "player"; playerId: number } | { role: "spectator"; playerId: null };
        };
        if (attachment.authenticated && attachment.actor?.role === "player") {
          activeHumanIds.add(attachment.actor.playerId);
        }
      }
      const activeHumanCount = activeHumanIds.size;
      return {
        started: state.started,
        finished: state.finished,
        phase: this.game?.phase ?? state.snapshot?.phase ?? "start",
        activeHumanCount,
      };
    } catch {
      return null;
    }
  }

  private send(socket: WebSocket, message: unknown): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
  }

  private scheduleCpuTurn(delayMs = CPU_ACTION_DELAY_MS + CPU_TURN_CHANGE_DELAY_MS): void {
    if (!this.roomState || !this.game || this.roomState.cpuPaused) return;
    const currentPlayer = this.game.players[this.game.currentPlayerIndex];
    if (this.game.phase === "playing" && currentPlayer?.isAI) {
      this.roomState.cpuStepAt = Date.now() + delayMs;
    } else {
      delete this.roomState.cpuStepAt;
    }
  }

  private runCpuStep(): void {
    if (!this.game || !this.roomState || this.game.phase !== "playing" || this.roomState.cpuPaused) return;
    const roomState = this.roomState;
    const player = this.game.players[this.game.currentPlayerIndex];
    if (!player?.isAI) return;

    if (roomState.cpuPendingBattle) {
      const { sourceId, targetId } = roomState.cpuPendingBattle;
      delete roomState.cpuPendingBattle;
      this.game.initiateBattle(
        this.game.territories[sourceId],
        this.game.territories[targetId],
      );
      this.scheduleCpuTurn(CPU_ATTACK_DELAY_MS);
      return;
    }

    const action = chooseStandardCpuAction(this.game, player.id);
    if (action.type === "attack") {
      const source = this.game.territories[action.sourceTerritoryId];
      const target = this.game.territories[action.targetTerritoryId];
      this.game.selectedTerritoryId = source.id;
      this.game.cpuBattleTargetTerritoryId = target.id;
      roomState.cpuPendingBattle = { sourceId: source.id, targetId: target.id };
      this.broadcast({
        type: "battle-select",
        source: source.serialize(),
        target: target.serialize(),
      });
      this.scheduleCpuTurn(UI_CONFIG.battleSelectionMs);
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
