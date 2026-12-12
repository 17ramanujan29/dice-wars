/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OnlineGameSession } from "./OnlineGameSession.js";

describe("OnlineGameSession game termination", () => {
  let game;
  let session;

  beforeEach(() => {
    sessionStorage.clear();
    game = { applySnapshot: vi.fn() };
    session = new OnlineGameSession(game);
    session.ended = false;
    session.gameStarted = true;
    session.role = "player";
  });

  it("requests a server-coordinated end game", () => {
    const send = vi.fn();
    session.socket = { readyState: WebSocket.OPEN, send };

    expect(session.requestEndGame()).toBe(true);
    expect(send).toHaveBeenCalledWith(JSON.stringify({ type: "end-game" }));
    expect(session.ended).toBe(false);
  });

  it("applies the final snapshot and closes when the server ends the game", () => {
    const close = vi.fn();
    const snapshot = { phase: "gameover", winnerId: null };
    const onGameEnded = vi.fn();
    session.socket = { close };
    session.token = "session-token";
    session.onGameEnded = onGameEnded;

    session.handleMessage({ type: "game-ended", snapshot });

    expect(game.applySnapshot).toHaveBeenCalledWith(snapshot);
    expect(onGameEnded).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(session.ended).toBe(true);
  });

  it("explains that the server needs updating when it rejects end-game", () => {
    const send = vi.fn();
    const onError = vi.fn();
    session.socket = { readyState: WebSocket.OPEN, send };
    session.onError = onError;

    session.requestEndGame();
    session.handleMessage({
      type: "error",
      message: "未対応のメッセージです。",
    });

    expect(onError).toHaveBeenCalledWith(
      "対戦サーバーが試合終了機能に対応していません。サーバーを更新してから再試行してください。",
    );
    expect(session.pendingEndGame).toBe(false);
  });
});

describe("OnlineGameSession game start", () => {
  it("distinguishes reconnects from an initial game-start broadcast", () => {
    const game = { applySnapshot: vi.fn() };
    const session = new OnlineGameSession(game);
    const onGameStart = vi.fn();
    session.onGameStart = onGameStart;

    session.beginGame({ phase: "playing" }, false);
    expect(onGameStart).toHaveBeenCalledWith(game, { phase: "playing" }, false);

    session.beginGame({ phase: "playing" }, true);
    expect(onGameStart).toHaveBeenCalledTimes(1);
  });
});

describe("OnlineGameSession resume", () => {
  it("restores the room token from tab storage after a page reload", async () => {
    const firstSession = new OnlineGameSession({ applySnapshot: vi.fn() });
    firstSession.roomId = "123456";
    firstSession.token = "session-token";
    firstSession.role = "host";
    firstSession.localPlayerId = 0;
    firstSession.storeSession();

    const resumedSession = new OnlineGameSession({ applySnapshot: vi.fn() });
    const connectSocket = vi.fn().mockResolvedValue(undefined);
    resumedSession.connectSocket = connectSocket;

    await expect(resumedSession.resumeSession("123456")).resolves.toBe(true);
    expect(connectSocket).toHaveBeenCalledOnce();
    expect(resumedSession.token).toBe("session-token");
    expect(resumedSession.role).toBe("host");
    expect(resumedSession.localPlayerId).toBe(0);
  });
});

describe("OnlineGameSession state refresh", () => {
  it("requests a current snapshot and skips battle effects until it arrives", () => {
    const game = { applySnapshot: vi.fn() };
    const session = new OnlineGameSession(game);
    session.ended = false;
    session.gameStarted = true;
    session.role = "spectator";
    const send = vi.fn();
    const onBattleStart = vi.fn();
    session.socket = { readyState: WebSocket.OPEN, send };
    session.onBattleStart = onBattleStart;

    expect(session.requestStateSync()).toBe(true);
    expect(send).toHaveBeenCalledWith(JSON.stringify({ type: "sync-state" }));
    session.handleMessage({ type: "battle-start" });
    expect(onBattleStart).not.toHaveBeenCalled();

    const snapshot = { phase: "playing", players: [] };
    session.handleMessage({ type: "state-refresh", snapshot });
    expect(game.applySnapshot).toHaveBeenCalledWith(snapshot);

    session.handleMessage({ type: "battle-start" });
    expect(onBattleStart).toHaveBeenCalledOnce();
  });
});

describe("OnlineGameSession CPU lobby requests", () => {
  let session;

  beforeEach(() => {
    session = new OnlineGameSession({ applySnapshot: vi.fn() });
    session.ended = false;
    session.role = "host";
  });

  it("sends the CPU lobby protocol messages", () => {
    const send = vi.fn();
    session.socket = { readyState: WebSocket.OPEN, send };

    expect(session.requestAddCpu()).toBe(true);
    expect(session.requestRemoveCpu()).toBe(true);
    expect(send.mock.calls.map(([message]) => JSON.parse(message))).toEqual([
      { type: "add-cpu" },
      { type: "remove-cpu" },
    ]);
  });

  it("explains that the worker needs updating when it rejects CPU changes", () => {
    const send = vi.fn();
    const onError = vi.fn();
    session.socket = { readyState: WebSocket.OPEN, send };
    session.onError = onError;

    expect(session.requestAddCpu()).toBe(true);
    session.handleMessage({
      type: "error",
      message: "未対応のメッセージです。",
    });

    expect(onError).toHaveBeenCalledWith(
      "対戦サーバーがCPUの追加・削除に対応していません。Workerを最新版に更新してから再試行してください。",
    );
    expect(session.pendingCpuChange).toBe(null);
  });
});
