import { UI_CONFIG, CONFIG } from "./config/index.js";
import { GameController } from "./core/GameController.js";
import { MapGenerator } from "./core/MapGenerator.js";
import { OnlineGameSession } from "./core/OnlineGameSession.js";
import { Renderer } from "./core/Renderer.js";
import { UIManager } from "./ui/UIManager.js";
import { InputHandler } from "./input/InputHandler.js";
import { chooseStandardCpuAction } from "./ai/StandardCpu.js";

// ゲームインスタンスの初期化
const canvas = document.getElementById("gameCanvas");
const game = new GameController();
const renderer = new Renderer("gameCanvas", game);
const ui = new UIManager();
const inputHandler = new InputHandler(canvas, renderer, game);
const onlineSession = new OnlineGameSession(game);

// ゲームモードの状態管理
let currentMode = "local";
let spectatorRefreshTimer = null;
let cpuTurnTimer = null;
let cpuActionsThisTurn = 0;
let cpuTurnPlayerId = null;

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
function returnToStartScreen() {
  window.clearInterval(spectatorRefreshTimer);
  spectatorRefreshTimer = null;
  window.clearTimeout(cpuTurnTimer);
  cpuTurnTimer = null;
  cpuTurnPlayerId = null;
  cpuActionsThisTurn = 0;
  if (currentMode === "online" || currentMode === "spectator")
    onlineSession.end("オンラインセッションを終了しました。");
  currentMode = "local";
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
  ui.showInGameUI();
  renderer.start();
}

function scheduleCpuTurn(state) {
  const player = state.players[state.currentPlayerIndex];
  if (
    currentMode !== "local" ||
    state.phase !== "playing"
  ) {
    cpuTurnPlayerId = null;
    cpuActionsThisTurn = 0;
    return;
  }
  if (!player?.isAI) {
    cpuTurnPlayerId = null;
    cpuActionsThisTurn = 0;
    return;
  }
  if (cpuTurnTimer !== null) {
    return;
  }

  if (cpuTurnPlayerId !== player.id) {
    cpuTurnPlayerId = player.id;
    cpuActionsThisTurn = 0;
  }

  cpuTurnTimer = window.setTimeout(() => {
    cpuTurnTimer = null;
    if (
      currentMode !== "local" ||
      game.phase !== "playing" ||
      game.currentPlayerIndex !== player.id
    ) {
      return;
    }

    if (cpuActionsThisTurn >= 40) {
      game.endTurn();
      return;
    }
    cpuActionsThisTurn++;
    const action = chooseStandardCpuAction(game, player.id);
    if (action.type === "attack") {
      game.initiateBattle(
        game.territories[action.sourceTerritoryId],
        game.territories[action.targetTerritoryId],
      );
    } else {
      game.endTurn();
    }
  }, 350);
}

/**
 * オンラインゲームを開始
 */
function startOnlineGame() {
  currentMode =
    onlineSession.role === "spectator" ? "spectator" : "online";
  ui.showInGameUI({ spectator: currentMode === "spectator" });
  renderer.start();
}

/**
 * ゲームの状態変化ハンドラ
 */
game.onStateChange = (state) => {
  const canEndTurn =
    (currentMode === "local" &&
      !state.players[state.currentPlayerIndex]?.isAI) ||
    (currentMode === "online" &&
      ["host", "player"].includes(onlineSession.role) &&
      onlineSession.localPlayerId === state.currentPlayerIndex);
  ui.updateGameState(state, returnToStartScreen, canEndTurn);
  scheduleCpuTurn(state);
};

/**
 * 戦闘開始ハンドラ（ローカル）
 */
game.onBattleStart = (source, target, attacker, defender) => {
  ui.setEndTurnAvailability(false);
  ui.showBattleStart(
    source,
    target,
    attacker,
    defender,
    CONFIG.ui.battleAnimationMs,
  );
};

/**
 * 戦闘終了ハンドラ（ローカル）
 */
game.onBattleEnd = (attackerScore, defenderScore, resultType) => {
  ui.showBattleEnd(
    attackerScore,
    defenderScore,
    resultType,
    CONFIG.ui.battleResultDisplayMs,
  );
};

/**
 * オンラインセッションのイベントハンドラ
 */
onlineSession.onLobbyChange = (lobby) => ui.showOnlineLobby(lobby);
onlineSession.onGameStart = startOnlineGame;

/**
 * オンライン戦闘開始ハンドラ
 * ローカルのonBattleStartと処理が重複しているため、共通化できる
 */
onlineSession.onBattleStart = (battle) => {
  ui.setEndTurnAvailability(false);
  ui.showBattleStart(
    battle.source,
    battle.target,
    battle.attacker,
    battle.defender,
    CONFIG.ui.battleAnimationMs,
  );
};

/**
 * オンライン戦闘終了ハンドラ
 * ローカルのonBattleEndと処理が重複しているため、共通化できる
 */
onlineSession.onBattleEnd = (battle) => {
  ui.showBattleEnd(
    battle.attackerScore,
    battle.defenderScore,
    battle.resultType,
    CONFIG.ui.battleResultDisplayMs,
  );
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
    .addEventListener("click", () => ui.showLocalSetup());
  document
    .getElementById("online-mode-btn")
    .addEventListener("click", () => ui.showOnlineSetup());
  document
    .getElementById("spectator-mode-btn")
    .addEventListener("click", showSpectatorRoomList);
  document
    .querySelectorAll(".back-to-mode")
    .forEach((button) =>
      button.addEventListener("click", () => {
        window.clearInterval(spectatorRefreshTimer);
        spectatorRefreshTimer = null;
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

    saveGameResult("quit");
    game.phase = "gameover";
    ui.showGameResult(game, returnToStartScreen);
  });

  // ゲーム終了キャンセル
  document
    .getElementById("cancel-quit-btn")
    .addEventListener("click", () =>
      document.getElementById("quit-modal").classList.add("hidden"),
    );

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
  currentMode = "spectator";
  ui.showSpectatorRooms([]);
  refreshSpectatorRooms();
  window.clearInterval(spectatorRefreshTimer);
  spectatorRefreshTimer = window.setInterval(refreshSpectatorRooms, 10000);
}

// イベントリスナーの設定
setupEventListeners();
setupRuleSync();
setupTerritoryClickHandler();

// 初期表示
ui.showStartMode();
