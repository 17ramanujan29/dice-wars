import { GameController } from "./core/GameController.js";
import { MapGenerator } from "./core/MapGenerator.js";
import { OnlineGameSession } from "./core/OnlineGameSession.js";
import { Renderer } from "./core/Renderer.js";
import { UIManager } from "./ui/UIManager.js";
import { InputHandler } from "./input/InputHandler.js";
import { CpuTurnController } from "./app/CpuTurnController.js";
import { showBattleStart, showBattleEnd } from "./app/BattlePresentation.js";
import {
  onlineGamePath,
  onlineLobbyPath,
  parseRoute,
  ROUTE_PATHS,
  spectatorGamePath,
} from "./app/Route.js";
import { CONFIG } from "./config/index.js";

const LOCAL_GAME_STORAGE_KEY = "dice_wars_local_game";
const fallbackRoute = new URLSearchParams(window.location.search).get("__route");
if (fallbackRoute) {
  const restoredUrl = new URL(fallbackRoute, window.location.origin);
  if (restoredUrl.origin === window.location.origin) {
    window.history.replaceState(
      null,
      "",
      `${restoredUrl.pathname}${restoredUrl.search}${restoredUrl.hash}`,
    );
  }
}

// ゲームインスタンスの初期化
const canvas = document.getElementById("gameCanvas");
const game = new GameController();
const renderer = new Renderer("gameCanvas", game);
const ui = new UIManager();
const inputHandler = new InputHandler(canvas, renderer, game);
const onlineSession = new OnlineGameSession(game);
const cpuTurnController = new CpuTurnController(game, {
  getMode: () => currentMode,
  turnChangeMs: CONFIG.ui.turnChangeDisplayMs,
});

// ゲームモードの状態管理
let currentMode = "local";
let spectatorRefreshTimer = null;

function navigateTo(path, { replace = false } = {}) {
  if (window.location.pathname === path) return;
  const method = replace ? "replaceState" : "pushState";
  window.history[method](null, "", path);
}

function saveLocalGame(state) {
  if (currentMode !== "local" || state.phase === "start") return;
  const snapshot = game.createSnapshot();
  if (snapshot.phase === "battling") {
    snapshot.phase = "playing";
    snapshot.selectedTerritoryId = null;
    snapshot.cpuBattleTargetTerritoryId = null;
  }
  sessionStorage.setItem(LOCAL_GAME_STORAGE_KEY, JSON.stringify(snapshot));
}

/**
 * 現在のルール設定を読み取る
 * @returns {Object} ルールオブジェクト
 */
function readRules() {
  const rules = {};
  document.querySelectorAll(".rule-toggle").forEach((checkbox) => {
    rules[checkbox.dataset.rule] = checkbox.checked;
  });
  rules.greatPowerThreshold = parseInt(
    document.getElementById("great-power-threshold").value,
    10,
  );
  rules.smallCountryThreshold = parseInt(
    document.getElementById("small-country-threshold").value,
    10,
  );
  rules.eightDiceCountLimitValue = parseInt(
    document.getElementById("eight-dice-count-limit").value,
    10,
  );
  return rules;
}

/**
 * ゲーム結果をローカルストレージに保存
 * @param {string} status - ゲームステータス
 */
function saveGameResult(status) {
  const history = JSON.parse(localStorage.getItem("dice_wars_history") || "[]");
  history.push({
    timestamp: new Date().toLocaleString(),
    status,
    playersCount: game.players.length,
    winner: game.winner ? game.winner.name : null,
    rules: { ...game.rules },
  });
  localStorage.setItem("dice_wars_history", JSON.stringify(history));
}

/**
 * スタート画面に戻る
 */
function returnToStartScreen({ updateRoute = true } = {}) {
  if (updateRoute) navigateTo(ROUTE_PATHS.home, { replace: true });
  window.clearInterval(spectatorRefreshTimer);
  spectatorRefreshTimer = null;
  cpuTurnController.cancel();
  if (currentMode === "online" || currentMode === "spectator")
    onlineSession.end("オンラインセッションを終了しました。");
  currentMode = "local";
  sessionStorage.removeItem(LOCAL_GAME_STORAGE_KEY);
  game.phase = "start";
  game.selectedTerritoryId = null;
  renderer.clear();
  ui.resetToStartScreen();
  ui.showStartMode();
}

/**
 * ローカルゲームを開始
 * @param {number} playerCount - プレイヤー数
 */
function startLocalGame(playerCount, cpuCount = 0) {
  currentMode = "local";
  const humanCount = playerCount - cpuCount;
  const playerNames = Array.from({ length: playerCount }, (_, index) =>
    index < humanCount ? `Player ${index + 1}` : `CPU ${index - humanCount + 1}`,
  );
  const playerTypes = Array.from({ length: playerCount }, (_, index) => ({
    isAI: index >= humanCount,
    cpuProfile: "standard",
  }));
  game.startGame(playerCount, readRules(), playerNames, playerTypes);
  navigateTo(ROUTE_PATHS.localGame);
  cpuTurnController.prime(game);
  cpuTurnController.pause();
  ui.showInGameUI();
  ui.setSelfPlayer({ name: "ローカル対戦", color: "#f1c40f" });
  renderer.start();
  ui.showGameStart("Local Match", () => cpuTurnController.resume(game));
}

/**
 * オンラインゲームを開始
 */
function startOnlineGame(gameSnapshotOwner, snapshot, showStartEffect = true) {
  currentMode =
    onlineSession.role === "spectator" ? "spectator" : "online";
  navigateTo(
    currentMode === "spectator"
      ? spectatorGamePath(onlineSession.roomId)
      : onlineGamePath(onlineSession.roomId),
    { replace: !showStartEffect },
  );
  ui.showInGameUI({ spectator: currentMode === "spectator" });

  if (currentMode === "spectator") {
    ui.setSelfPlayer(null);
  } else {
    const player = snapshot?.players?.find(
      (candidate) => candidate.id === onlineSession.localPlayerId,
    );
    ui.setSelfPlayer(player || null);
  }

  renderer.start();
  if (showStartEffect && currentMode !== "spectator") {
    ui.showGameStart("Online Match");
  }
}

/**
 * ゲームの状態変化ハンドラ
 */
game.onStateChange = (state) => {
  saveLocalGame(state);
  const canEndTurn =
    (currentMode === "local" &&
      !state.players[state.currentPlayerIndex]?.isAI) ||
    (currentMode === "online" &&
      ["host", "player"].includes(onlineSession.role) &&
      onlineSession.localPlayerId === state.currentPlayerIndex);
  ui.updateGameState(
    state,
    returnToStartScreen,
    canEndTurn,
    currentMode === "spectator",
  );
  if (!document.getElementById("game-start-effect")?.classList.contains("active")) {
    cpuTurnController.schedule(state);
  }
};

/**
 * 戦闘開始ハンドラ（ローカル）
 */
game.onBattleStart = (source, target, attacker, defender) => {
  showBattleStart(ui, { source, target, attacker, defender });
};

/**
 * 戦闘終了ハンドラ（ローカル）
 */
game.onBattleEnd = (attackerScore, defenderScore, resultType) => {
  showBattleEnd(ui, { attackerScore, defenderScore, resultType });
};

/**
 * オンラインセッションのイベントハンドラ
 */
onlineSession.onLobbyChange = (lobby) => {
  navigateTo(onlineLobbyPath(lobby.roomId));
  ui.showOnlineLobby(lobby);
};
onlineSession.onGameStart = startOnlineGame;

/** オンライン戦闘開始ハンドラ */
onlineSession.onBattleStart = (battle) => {
  game.selectedTerritoryId = null;
  game.cpuBattleTargetTerritoryId = null;
  showBattleStart(ui, battle);
};

/** オンライン戦闘終了ハンドラ */
onlineSession.onBattleEnd = (battle) => {
  game.selectedTerritoryId = null;
  game.cpuBattleTargetTerritoryId = null;
  showBattleEnd(ui, battle);
};

onlineSession.onGameEnded = () => {
  if (currentMode !== "spectator") saveGameResult("quit");
};
onlineSession.onError = (message) => {
  if (!document.getElementById("quit-modal").classList.contains("hidden")) {
    ui.showQuitError(message);
    document.getElementById("confirm-quit-btn").disabled = false;
  } else {
    ui.showOnlineError(message);
  }
};

/**
 * オンラインセッション終了ハンドラ
 */
onlineSession.onSessionEnd = (reason) => {
  navigateTo(ROUTE_PATHS.home, { replace: true });
  currentMode = "local";
  game.phase = "start";
  renderer.clear();
  ui.resetToStartScreen();
  ui.showStartMode();
  ui.showOnlineError(reason);
};

/**
 * UIイベントリスナーの設定
 */
function setupEventListeners() {
  // モード選択
  document
    .getElementById("local-mode-btn")
    .addEventListener("click", () => {
      navigateTo(ROUTE_PATHS.localSetup);
      ui.showLocalSetup();
    });
  document
    .getElementById("online-mode-btn")
    .addEventListener("click", () => {
      navigateTo(ROUTE_PATHS.onlineSetup);
      ui.showOnlineSetup();
    });
  document
    .getElementById("spectator-mode-btn")
    .addEventListener("click", showSpectatorRoomList);
  document
    .querySelectorAll(".back-to-mode")
    .forEach((button) =>
      button.addEventListener("click", () => {
        navigateTo(ROUTE_PATHS.home);
        window.clearInterval(spectatorRefreshTimer);
        spectatorRefreshTimer = null;
        currentMode = "local";
        ui.showStartMode();
      }),
    );

  const playerCountInput = document.getElementById("local-player-count");
  const cpuCountInput = document.getElementById("local-cpu-count");
  const maxPlayerCount = MapGenerator.getMaxPlayerCount();
  playerCountInput.max = String(maxPlayerCount);

  const clampIntegerInput = (input, min, max) => {
    const value = Number(input.value);
    const normalized = Number.isSafeInteger(value)
      ? Math.min(max, Math.max(min, value))
      : min;
    input.value = String(normalized);
    return normalized;
  };
  const syncCpuCountLimit = (normalizePlayerCount = false) => {
    if (normalizePlayerCount) {
      clampIntegerInput(playerCountInput, 2, maxPlayerCount);
    }
    const parsedPlayerCount = Number(playerCountInput.value);
    const playerCount = Number.isSafeInteger(parsedPlayerCount)
      ? Math.min(maxPlayerCount, Math.max(2, parsedPlayerCount))
      : 2;
    cpuCountInput.max = String(playerCount);
    if (Number(cpuCountInput.value) > playerCount) {
      cpuCountInput.value = String(playerCount);
    }
  };
  playerCountInput.addEventListener("input", () => syncCpuCountLimit());
  playerCountInput.addEventListener("change", () => syncCpuCountLimit(true));
  cpuCountInput.addEventListener("input", () => {
    const playerCount = Math.min(
      maxPlayerCount,
      Math.max(2, Number(playerCountInput.value) || 2),
    );
    if (cpuCountInput.value !== "") {
      clampIntegerInput(cpuCountInput, 0, playerCount);
    }
  });
  cpuCountInput.addEventListener("change", () => {
    const playerCount = clampIntegerInput(playerCountInput, 2, maxPlayerCount);
    clampIntegerInput(cpuCountInput, 0, playerCount);
  });

  document.getElementById("start-local-game-btn").addEventListener("click", () => {
    const playerCount = Number(playerCountInput.value);
    const cpuCount = Number(cpuCountInput.value);
    const errorEl = document.getElementById("local-setup-error");
    if (
      !Number.isSafeInteger(playerCount) ||
      playerCount < 2 ||
      playerCount > maxPlayerCount
    ) {
      errorEl.textContent =
        `プレイヤー人数は2〜${maxPlayerCount}人の整数で入力してください。`;
      return;
    }
    if (!Number.isSafeInteger(cpuCount) || cpuCount < 0 || cpuCount > playerCount) {
      errorEl.textContent = "CPUの人数は0人以上、プレイヤー人数以下にしてください。";
      return;
    }
    errorEl.textContent = "";
    try {
      startLocalGame(playerCount, cpuCount);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errorEl.textContent = `ゲームを開始できませんでした: ${message}`;
    }
  });

  // オンラインルーム作成
  document
    .getElementById("create-room-btn")
    .addEventListener("click", async () => {
      ui.clearOnlineError();
      currentMode = "online";
      try {
        await onlineSession.createRoom(
          document.getElementById("online-player-name").value.trim(),
        );
      } catch (error) {
        ui.showOnlineError(error.message || "ルームを作成できませんでした。");
      }
    });

  // オンラインルーム参加フォーム表示
  document.getElementById("join-room-btn").addEventListener("click", () => {
    document.getElementById("join-room-form").classList.remove("hidden");
  });

  document.getElementById("room-code-input").addEventListener("beforeinput", (event) => {
    if (event.data && /[^0-9]/.test(event.data)) event.preventDefault();
  });

  document.getElementById("room-code-input").addEventListener("input", (event) => {
    event.target.value = event.target.value.replace(/[^0-9]/g, "").slice(0, 6);
  });

  document
    .getElementById("copy-room-code-btn")
    .addEventListener("click", async () => {
      const roomCode = document.getElementById("room-code").innerText.trim();
      if (!/^[0-9]{6}$/.test(roomCode)) {
        ui.showRoomCodeCopyStatus("コピーできるルームコードがありません。", true);
        return;
      }
      if (!navigator.clipboard?.writeText) {
        ui.showRoomCodeCopyStatus(
          "このブラウザーではクリップボードを利用できません。",
          true,
        );
        return;
      }

      try {
        await navigator.clipboard.writeText(roomCode);
        ui.showRoomCodeCopyStatus("ルームコードをコピーしました。");
      } catch {
        ui.showRoomCodeCopyStatus(
          "コピーに失敗しました。ブラウザーのクリップボード権限を確認してください。",
          true,
        );
      }
    });

  // オンラインルーム参加
  document
    .getElementById("connect-room-btn")
    .addEventListener("click", async () => {
      ui.clearOnlineError();
      currentMode = "online";
      const roomCode = document.getElementById("room-code-input").value.trim();
      if (!/^[0-9]{6}$/.test(roomCode)) {
        ui.showOnlineError("ルームコードは数字6桁で入力してください。");
        return;
      }
      try {
        await onlineSession.joinRoom(
          roomCode,
          document.getElementById("online-player-name").value.trim(),
        );
      } catch (error) {
        if (error.status === 404 || error.status === 400) {
          ui.showRoomError();
        } else {
          ui.showOnlineError(error.message || "ルームに参加できませんでした。");
        }
      }
    });

  // ルームエラーモーダル閉じる
  document
    .getElementById("close-room-error-btn")
    .addEventListener("click", () => ui.hideRoomError());

  // オンラインゲーム開始
  document
    .getElementById("start-online-btn")
    .addEventListener("click", () => onlineSession.startGame());
  document
    .getElementById("add-online-cpu-btn")
    .addEventListener("click", () => onlineSession.requestAddCpu());
  document
    .getElementById("remove-online-cpu-btn")
    .addEventListener("click", () => onlineSession.requestRemoveCpu());

  // オンラインロビー退出
  document
    .getElementById("leave-online-btn")
    .addEventListener("click", () => {
      onlineSession.leave();
      returnToStartScreen();
    });

  document
    .getElementById("refresh-spectator-rooms-btn")
    .addEventListener("click", refreshSpectatorRooms);
  document
    .getElementById("spectator-room-list")
    .addEventListener("click", async (event) => {
      const button = event.target.closest(".spectate-room-btn");
      if (!button) return;
      ui.clearSpectatorError();
      button.disabled = true;
      try {
        await onlineSession.spectateRoom(button.dataset.roomId);
      } catch (error) {
        button.disabled = false;
        ui.showSpectatorError(
          error.message || "部屋に接続できませんでした。",
        );
      }
    });

  // オンライン設定ボタン
  document.getElementById("online-settings-btn").addEventListener("click", () => {
    ui.setRules(onlineSession.rules);
    ui.showSettingsModal(onlineSession.role === "host");
  });

  // ターン終了ボタン
  document.getElementById("end-turn-btn").addEventListener("click", () => {
    if (currentMode === "online") onlineSession.requestEndTurn();
    else game.endTurn();
  });

  // ゲーム終了ボタン
  document
    .getElementById("quit-game-btn")
    .addEventListener("click", () => {
      cpuTurnController.pause();
      if (currentMode === "online") onlineSession.requestCpuPause();
      ui.showQuitError("");
      document.getElementById("confirm-quit-btn").disabled = false;
      document.getElementById("quit-modal").classList.remove("hidden");
    });

  // ゲーム終了確認
  document.getElementById("confirm-quit-btn").addEventListener("click", () => {
    if (currentMode === "spectator") {
      returnToStartScreen();
      return;
    }

    if (currentMode === "online") {
      if (!onlineSession.requestEndGame()) {
        ui.showQuitError("サーバーに接続できません。再接続後にもう一度お試しください。");
      } else {
        document.getElementById("confirm-quit-btn").disabled = true;
      }
      return;
    }

    cpuTurnController.cancel();
    game.cancelPendingBattleTimers();
    saveGameResult("quit");
    game.phase = "gameover";
    ui.showGameResult(game, returnToStartScreen);
  });

  // ゲーム終了キャンセル
  document
    .getElementById("cancel-quit-btn")
    .addEventListener("click", () => {
      document.getElementById("quit-modal").classList.add("hidden");
      if (currentMode === "online") onlineSession.requestCpuResume();
      else cpuTurnController.resume(game);
    });

  // 設定オープン（ローカルスタート時）
  document.getElementById("open-settings-btn").addEventListener("click", () => {
    ui.showSettingsModal(true);
  });

  // 設定クローズ
  document.getElementById("close-settings-btn").addEventListener("click", () => {
    ui.hideSettingsModal(
      true,
      () => {
        if (onlineSession.role === "host") {
          onlineSession.setRoomSettings(readRules());
        }
      },
      { currentMode, game, onlineSession }
    );
  });

  // インゲーム設定ボタン
  document
    .getElementById("in-game-settings-btn")
    .addEventListener("click", () => {
      ui.setRules(game.rules);
      ui.showSettingsModal(false);
    });
}

/**
 * ルールトグルと入力フィールドの同期設定
 */
function setupRuleSync() {
  ui.syncRuleToggleInput(ui.greatPowerRuleCb, ui.greatPowerThresholdInput);
  ui.syncRuleToggleInput(ui.smallCountryRuleCb, ui.smallCountryThresholdInput);
  ui.syncRuleToggleInput(
    ui.eightDiceCountLimitCb,
    ui.eightDiceCountLimitInput,
  );
  
  ui.greatPowerRuleCb.addEventListener("change", (event) =>
    ui.syncRuleToggleInput(event.target, ui.greatPowerThresholdInput),
  );
  ui.smallCountryRuleCb.addEventListener("change", (event) =>
    ui.syncRuleToggleInput(event.target, ui.smallCountryThresholdInput),
  );
  ui.eightDiceCountLimitCb.addEventListener("change", (event) =>
    ui.syncRuleToggleInput(event.target, ui.eightDiceCountLimitInput),
  );
  ui.cpuBalancedInitialBonusCb.addEventListener("change", () => {
    if (!ui.cpuBalancedInitialBonusCb.checked) return;
    ui.latterBonusDiceCb.checked = false;
    ui.latterBonusDice2Cb.checked = false;
  });
  [ui.latterBonusDiceCb, ui.latterBonusDice2Cb].forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) ui.cpuBalancedInitialBonusCb.checked = false;
    });
  });
}

/**
 * 領土クリックハンドラの設定
 */
function setupTerritoryClickHandler() {
  inputHandler.onTerritoryClick = (territoryId) => {
    if (currentMode === "spectator") return;
    if (currentMode === "local" && game.players[game.currentPlayerIndex]?.isAI) {
      return;
    }
    if (currentMode === "online")
      onlineSession.requestTerritoryClick(territoryId);
    else game.handleTerritoryClick(territoryId);
  };
}

async function refreshSpectatorRooms() {
  ui.clearSpectatorError();
  try {
    const rooms = await onlineSession.listRooms();
    ui.showSpectatorRooms(rooms);
  } catch (error) {
    ui.showSpectatorError(error.message || "部屋一覧を取得できませんでした。");
  }
}

function showSpectatorRoomList() {
  navigateTo(ROUTE_PATHS.spectatorRooms);
  currentMode = "spectator";
  ui.showSpectatorRooms([]);
  refreshSpectatorRooms();
  window.clearInterval(spectatorRefreshTimer);
  spectatorRefreshTimer = window.setInterval(refreshSpectatorRooms, 10000);
}

function restoreLocalGame() {
  const savedSnapshot = sessionStorage.getItem(LOCAL_GAME_STORAGE_KEY);
  if (!savedSnapshot) return false;

  let snapshot;
  try {
    snapshot = JSON.parse(savedSnapshot);
  } catch {
    sessionStorage.removeItem(LOCAL_GAME_STORAGE_KEY);
    return false;
  }

  if (!Array.isArray(snapshot.players) || !Array.isArray(snapshot.territories)) {
    sessionStorage.removeItem(LOCAL_GAME_STORAGE_KEY);
    return false;
  }

  currentMode = "local";
  cpuTurnController.pause();
  ui.showInGameUI();
  ui.setSelfPlayer({ name: "ローカル対戦", color: "#f1c40f" });
  game.applySnapshot(snapshot);
  renderer.start();
  cpuTurnController.prime(game);
  if (game.phase === "playing") cpuTurnController.resume(game);
  return true;
}

function showExistingOnlineSession() {
  if (onlineSession.gameStarted) {
    startOnlineGame(game, game.createSnapshot(), false);
    game.notifyStateChange();
    return;
  }
  currentMode = "online";
  navigateTo(onlineLobbyPath(onlineSession.roomId), { replace: true });
  ui.showOnlineLobby({
    roomId: onlineSession.roomId,
    role: onlineSession.role,
    players: onlineSession.players,
    rules: onlineSession.rules,
  });
}

async function restoreOnlineSession(roomId) {
  if (
    !onlineSession.ended &&
    onlineSession.roomId === roomId &&
    onlineSession.socket?.readyState === WebSocket.OPEN
  ) {
    showExistingOnlineSession();
    return;
  }

  if (!(await onlineSession.resumeSession(roomId))) {
    throw new Error("復帰できるオンラインセッションがありません。");
  }
}

function showOnlineResumeError(error) {
  returnToStartScreen();
  navigateTo(ROUTE_PATHS.onlineSetup, { replace: true });
  ui.showOnlineSetup();
  ui.showOnlineError(
    error instanceof Error ? error.message : "対戦に復帰できませんでした。",
  );
}

async function restoreApplicationRoute() {
  const route = parseRoute(window.location.pathname);
  if (!route) {
    returnToStartScreen();
    return;
  }

  const isOnlineRoute = [
    "onlineLobby",
    "onlineGame",
    "spectatorGame",
  ].includes(route.screen);
  const sameOnlineSession =
    isOnlineRoute &&
    !onlineSession.ended &&
    onlineSession.roomId === route.roomId;
  const activeOnlineSession =
    !onlineSession.ended &&
    (currentMode === "online" || currentMode === "spectator");
  const activeOnlineGame =
    game.phase !== "start" &&
    (currentMode === "online" || currentMode === "spectator");
  const activeLocalGame = currentMode === "local" && game.phase !== "start";
  if (
    ((activeOnlineSession || activeOnlineGame) && !sameOnlineSession) ||
    (activeLocalGame && route.screen !== "localGame")
  ) {
    returnToStartScreen({ updateRoute: false });
  }

  if (route.screen === "home") {
    returnToStartScreen();
  } else if (route.screen === "localSetup") {
    currentMode = "local";
    ui.showLocalSetup();
  } else if (route.screen === "localGame") {
    if (!restoreLocalGame()) {
      navigateTo(ROUTE_PATHS.localSetup, { replace: true });
      ui.showLocalSetup();
    }
  } else if (route.screen === "onlineSetup") {
    currentMode = "local";
    ui.showOnlineSetup();
  } else if (route.screen === "spectatorRooms") {
    showSpectatorRoomList();
  } else if (isOnlineRoute) {
    try {
      await restoreOnlineSession(route.roomId);
    } catch (error) {
      showOnlineResumeError(error);
    }
  }
}

// イベントリスナーの設定
setupEventListeners();
setupRuleSync();
setupTerritoryClickHandler();

window.addEventListener("beforeunload", (event) => {
  if (
    currentMode !== "online" ||
    !onlineSession.gameStarted ||
    onlineSession.ended ||
    game.phase === "start" ||
    game.phase === "gameover"
  ) {
    return;
  }

  event.preventDefault();
  event.returnValue = "試合から退出する可能性があります。よろしいですか？";
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    if (currentMode === "online" || currentMode === "spectator") {
      onlineSession.suspendBattleEffects();
    }
    return;
  }

  if (game.phase === "start") return;
  ui.cancelBattleTimers();
  renderer.render();
  if (currentMode === "online" || currentMode === "spectator") {
    onlineSession.requestStateSync();
  }
});

// 初期表示
window.addEventListener("popstate", () => {
  void restoreApplicationRoute();
});
void restoreApplicationRoute();
