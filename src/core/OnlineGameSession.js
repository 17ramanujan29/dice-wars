const SESSION_STORAGE_PREFIX = "dice_wars_online_session:";

function resolveServerUrl() {
  const configuredUrl = import.meta.env.VITE_GAME_SERVER_URL?.trim();
  if (configuredUrl) return configuredUrl.replace(/\/+$/, "");

  if (["localhost", "127.0.0.1"].includes(window.location.hostname)) {
    return "http://127.0.0.1:8787";
  }

  return window.location.origin;
}

export class OnlineGameSession {
  constructor(game) {
    this.game = game;
    this.serverUrl = resolveServerUrl();
    this.role = null;
    this.localPlayerId = null;
    this.roomId = "";
    this.token = "";
    this.players = [];
    this.rules = {};
    this.gameStarted = false;
    this.ended = true;
    this.pendingEndGame = false;
    this.pendingCpuChange = null;
    this.pendingStateSync = false;
    this.suppressBattleEffects = false;
    this.socket = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.onLobbyChange = null;
    this.onGameStart = null;
    this.onBattleStart = null;
    this.onBattleEnd = null;
    this.onGameEnded = null;
    this.onSessionEnd = null;
    this.onError = null;
  }

  async listRooms() {
    const response = await this.request("/api/rooms");
    if (!Array.isArray(response.rooms)) {
      throw new Error("部屋一覧の応答形式が正しくありません。");
    }
    return response.rooms;
  }

  async createRoom(name) {
    const result = await this.request("/api/rooms", {
      method: "POST",
      body: { name },
    });
    await this.startSession(result, "host");
  }

  async joinRoom(roomId, name) {
    const result = await this.request(
      `/api/rooms/${encodeURIComponent(roomId.trim())}/join`,
      { method: "POST", body: { name } },
    );
    await this.startSession(result, "player");
  }

  async spectateRoom(roomId) {
    const result = await this.request(
      `/api/rooms/${encodeURIComponent(roomId.trim())}/spectate`,
      { method: "POST", body: {} },
    );
    await this.startSession(result, "spectator");
  }

  async startSession(result, expectedRole) {
    if (!result.roomId || !result.token) {
      throw new Error("サーバーからルーム認証情報を取得できませんでした。");
    }
    this.ended = false;
    this.gameStarted = false;
    this.role = expectedRole;
    this.localPlayerId =
      expectedRole === "host" ? 0 : (result.playerId ?? null);
    this.roomId = result.roomId;
    this.token = result.token;
    this.players = result.players || [];
    this.rules = {};
    this.reconnectAttempts = 0;
    this.storeSession();

    try {
      await this.connectSocket();
    } catch (error) {
      this.ended = true;
      this.token = "";
      this.clearStoredSession(this.roomId);
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.socket?.close();
      this.socket = null;
      throw error;
    }
  }

  async resumeSession(roomId) {
    const stored = sessionStorage.getItem(this.getSessionStorageKey(roomId));
    if (!stored) return false;

    let session;
    try {
      session = JSON.parse(stored);
    } catch {
      this.clearStoredSession(roomId);
      throw new Error("保存されたオンラインセッション情報を読み取れません。");
    }
    if (
      session.roomId !== roomId ||
      typeof session.token !== "string" ||
      !session.token
    ) {
      this.clearStoredSession(roomId);
      return false;
    }

    await this.startSession(
      {
        roomId: session.roomId,
        token: session.token,
        playerId: session.playerId,
      },
      session.role || "player",
    );
    return true;
  }

  getSessionStorageKey(roomId = this.roomId) {
    return `${SESSION_STORAGE_PREFIX}${roomId}`;
  }

  storeSession() {
    if (!this.roomId || !this.token) return;
    sessionStorage.setItem(
      this.getSessionStorageKey(),
      JSON.stringify({
        roomId: this.roomId,
        token: this.token,
        role: this.role,
        playerId: this.localPlayerId,
      }),
    );
  }

  clearStoredSession(roomId = this.roomId) {
    if (roomId) sessionStorage.removeItem(this.getSessionStorageKey(roomId));
  }

  async request(path, { method = "GET", body } = {}) {
    if (!this.serverUrl) {
      throw new Error(
        "対戦サーバーURLが未設定です。VITE_GAME_SERVER_URLを設定してください。",
      );
    }

    let response;
    try {
      response = await fetch(`${this.serverUrl}${path}`, {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error(
        "対戦サーバーに接続できません。サーバーが起動しているか確認してください。",
      );
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("対戦サーバーから正しい応答を受け取れませんでした。");
    }
    if (!response.ok) {
      const error = new Error(result.error || "サーバー要求に失敗しました。");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  connectSocket() {
    if (!this.serverUrl) {
      return Promise.reject(
        new Error("対戦サーバーURLが未設定です。VITE_GAME_SERVER_URLを設定してください。"),
      );
    }
    const wsUrl = new URL(this.serverUrl);
    wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
    wsUrl.pathname = `/api/rooms/${encodeURIComponent(this.roomId)}/ws`;

    return new Promise((resolve, reject) => {
      let authenticated = false;
      const socket = new WebSocket(wsUrl);
      this.socket = socket;
      const timeout = window.setTimeout(() => {
        if (authenticated) return;
        reject(new Error("対戦サーバーへの接続がタイムアウトしました。"));
        socket.close();
      }, 10000);

      socket.addEventListener("open", () => {
        socket.send(
          JSON.stringify({ type: "authenticate", token: this.token }),
        );
      });
      socket.addEventListener("message", (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          this.onError?.("サーバーから不正なメッセージを受信しました。");
          return;
        }
        if (message.type === "error" && !authenticated) {
          window.clearTimeout(timeout);
          reject(new Error(message.message || "認証に失敗しました。"));
          socket.close();
        }
        if (message.type === "session" && !authenticated) {
          authenticated = true;
          window.clearTimeout(timeout);
          this.reconnectAttempts = 0;
          resolve();
        }
        this.handleMessage(message);
      });
      socket.addEventListener("error", () => {
        if (!authenticated) {
          window.clearTimeout(timeout);
          reject(new Error("対戦サーバーとのWebSocket接続に失敗しました。"));
        }
      });
      socket.addEventListener("close", () => {
        window.clearTimeout(timeout);
        if (!this.ended && this.socket === socket) this.scheduleReconnect();
      });
    });
  }

  scheduleReconnect() {
    if (this.reconnectTimer || this.ended) return;
    this.reconnectAttempts += 1;
    const delay = Math.min(1000 * 2 ** (this.reconnectAttempts - 1), 15000);
    this.onError?.(`接続が切れました。${Math.ceil(delay / 1000)}秒後に再接続します。`);
    this.reconnectTimer = window.setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        await this.connectSocket();
      } catch {
        if (!this.ended) this.scheduleReconnect();
      }
    }, delay);
  }

  handleMessage(message) {
    if (message.type === "session") {
      this.role =
        message.role === "player" && message.playerId === 0
          ? "host"
          : message.role;
      this.localPlayerId = message.playerId;
      this.roomId = message.roomId;
      this.players = message.players || [];
      this.rules = message.rules || {};
      this.storeSession();
      if (message.gameStarted && message.snapshot) {
        this.pendingStateSync = false;
        this.suppressBattleEffects = false;
        this.beginGame(message.snapshot, false);
      } else {
        this.onLobbyChange?.({
          roomId: this.roomId,
          role: this.role,
          players: this.players,
          rules: this.rules,
        });
      }
    } else if (message.type === "lobby-state") {
      this.players = message.players || [];
      this.rules = message.rules || {};
      if (message.role) {
        this.role =
          message.role === "player" && message.playerId === 0
            ? "host"
            : message.role;
        this.localPlayerId = message.playerId;
      }
      this.onLobbyChange?.({
        roomId: this.roomId,
        role: this.role,
        players: this.players,
        rules: this.rules,
      });
    } else if (message.type === "game-start") {
      this.players = message.players || this.players;
      this.beginGame(message.snapshot, true);
    } else if (message.type === "state-sync") {
      if (message.snapshot) {
        this.game.applySnapshot(message.snapshot);
        this.players = message.snapshot.players || this.players;
      }
    } else if (message.type === "state-refresh") {
      if (!message.snapshot) {
        this.pendingStateSync = false;
        this.suppressBattleEffects = false;
        this.onError?.("サーバーから最新のゲーム状態を受け取れませんでした。");
        return;
      }
      this.game.applySnapshot(message.snapshot);
      this.players = message.snapshot.players || this.players;
      this.pendingStateSync = false;
      this.suppressBattleEffects = false;
    } else if (message.type === "battle-select") {
      this.game.selectedTerritoryId = message.source?.id ?? null;
      this.game.cpuBattleTargetTerritoryId = message.target?.id ?? null;
      this.game.notifyStateChange();
    } else if (message.type === "battle-start") {
      if (!this.suppressBattleEffects) this.onBattleStart?.(message);
    } else if (message.type === "battle-end") {
      if (!this.suppressBattleEffects) this.onBattleEnd?.(message);
    } else if (message.type === "game-ended") {
      if (!message.snapshot) {
        this.onError?.("サーバーから試合終了状態を受け取れませんでした。");
        return;
      }
      this.pendingEndGame = false;
      this.finish("オンライン試合が終了しました。", false);
      this.game.applySnapshot(message.snapshot);
      this.onGameEnded?.();
    } else if (message.type === "session-ended") {
      this.finish(message.reason || "オンラインセッションが終了しました。");
    } else if (message.type === "error") {
      if (this.pendingStateSync) {
        this.pendingStateSync = false;
        this.suppressBattleEffects = false;
      }
      let errorMessage = message.message || "サーバー要求に失敗しました。";
      if (message.message === "未対応のメッセージです。") {
        if (this.pendingEndGame) {
          errorMessage =
            "対戦サーバーが試合終了機能に対応していません。サーバーを更新してから再試行してください。";
        } else if (this.pendingCpuChange) {
          errorMessage =
            "対戦サーバーがCPUの追加・削除に対応していません。Workerを最新版に更新してから再試行してください。";
        }
      }
      this.pendingEndGame = false;
      this.pendingCpuChange = null;
      this.onError?.(errorMessage);
    }
  }

  beginGame(snapshot, showStartEffect = true) {
    if (!snapshot) {
      this.onError?.("サーバーからゲーム状態を受け取れませんでした。");
      return;
    }
    if (!this.gameStarted) this.onGameStart?.(this.game, snapshot, showStartEffect);
    this.gameStarted = true;
    this.game.applySnapshot(snapshot);
  }

  setRoomSettings(rules) {
    if (this.role !== "host" || this.gameStarted) return;
    this.rules = { ...rules };
    this.send({ type: "set-rules", rules: this.rules });
  }

  startGame() {
    if (this.role !== "host" || this.players.length < 2) return;
    this.send({ type: "start-game" });
  }

  requestTerritoryClick(territoryId) {
    if (!["host", "player"].includes(this.role) || !this.gameStarted) return;
    this.send({
      type: "action-request",
      action: "territory-click",
      territoryId,
    });
  }

  suspendBattleEffects() {
    this.suppressBattleEffects = true;
  }

  requestStateSync() {
    if (
      this.ended ||
      !this.gameStarted ||
      !["host", "player", "spectator"].includes(this.role)
    ) {
      return false;
    }
    this.pendingStateSync = true;
    this.suppressBattleEffects = true;
    const sent = this.send({ type: "sync-state" });
    if (!sent) {
      this.pendingStateSync = false;
      this.suppressBattleEffects = false;
    }
    return sent;
  }

  requestEndTurn() {
    if (!["host", "player"].includes(this.role) || !this.gameStarted) return;
    this.send({ type: "action-request", action: "end-turn" });
  }

  requestAddCpu() {
    if (this.role !== "host" || this.gameStarted) return false;
    const sent = this.send({ type: "add-cpu" });
    this.pendingCpuChange = sent ? "add" : null;
    return sent;
  }

  requestRemoveCpu() {
    if (this.role !== "host" || this.gameStarted) return false;
    const sent = this.send({ type: "remove-cpu" });
    this.pendingCpuChange = sent ? "remove" : null;
    return sent;
  }

  requestCpuPause() {
    if (!["host", "player"].includes(this.role) || !this.gameStarted) return false;
    return this.send({ type: "cpu-pause" });
  }

  requestCpuResume() {
    if (!["host", "player"].includes(this.role) || !this.gameStarted) return false;
    return this.send({ type: "cpu-resume" });
  }

  requestEndGame() {
    if (!["host", "player"].includes(this.role) || !this.gameStarted) return false;
    const sent = this.send({ type: "end-game" });
    this.pendingEndGame = sent;
    return sent;
  }

  send(message) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.onError?.("サーバーに接続されていません。再接続をお待ちください。");
      return false;
    }
    this.socket.send(JSON.stringify(message));
    return true;
  }

  finish(reason, notify = true) {
    if (this.ended) return;
    this.ended = true;
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.socket?.close();
    this.socket = null;
    this.clearStoredSession();
    this.token = "";
    if (notify) this.onSessionEnd?.(reason);
  }

  end(reason = "オンラインセッションを終了しました。") {
    this.finish(reason, false);
  }

  leave() {
    if (!this.ended && this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: "leave" }));
    }
    this.finish("オンラインロビーから退出しました。", false);
  }
}
