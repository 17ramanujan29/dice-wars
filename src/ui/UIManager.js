import { CONFIG } from "../config/index.js";
import { getStandardCpuTurnAwarePowers } from "../ai/StandardCpu.js";

export class UIManager {
  constructor() {
    this.turnInfoEl = document.getElementById("turn-info");
    this.playerStatsEl = document.getElementById("player-stats");
    this.endTurnBtn = document.getElementById("end-turn-btn");
    this.inGameSettingsBtn = document.getElementById("in-game-settings-btn");
    this.quitGameBtn = document.getElementById("quit-game-btn");
    this.quitConfirmationTitleEl = document.getElementById(
      "quit-confirmation-title",
    );
    this.startScreenEl = document.getElementById("start-screen");
    this.battleModalEl = document.getElementById("battle-modal");
    this.settingsModalEl = document.getElementById("settings-modal");
    this.quitModalEl = document.getElementById("quit-modal");
    this.gameResultScreenEl = document.getElementById("game-result-screen");
    this.gameResultWinnerEl = document.getElementById("game-result-winner");
    this.gameResultPlayersEl = document.getElementById("game-result-players");
    this.roomErrorModalEl = document.getElementById("room-error-modal");
    this.battleAnimationTimer = null;
    this.battleHideTimer = null;
    this.selfPlayerBadgeEl = document.getElementById("self-player-badge");
    this.gameStartEl = document.getElementById("game-start-effect");
    this.gameStartSubtitleEl = document.getElementById("game-start-subtitle");
    this.gameStartTimer = null;
    this.turnChangeEl = document.getElementById("turn-change-effect");
    this.turnChangeNameEl = document.getElementById("turn-change-name");
    this.turnChangeTimer = null;
    this.lastTurnPlayerId = null;
    this.cachedCpuEvaluationKey = null;
    this.cachedCpuEvaluation = null;
    this.modeSelectionEl = document.getElementById("mode-selection");
    this.localSetupEl = document.getElementById("local-setup");
    this.onlineSetupEl = document.getElementById("online-setup");
    this.onlineLobbyEl = document.getElementById("online-lobby");
    this.spectatorRoomsEl = document.getElementById("spectator-rooms");
    
    // 設定関連の要素をキャッシュ
    this.greatPowerRuleCb = document.getElementById("great-power-rule");
    this.greatPowerThresholdInput = document.getElementById("great-power-threshold");
    this.smallCountryRuleCb = document.getElementById("small-country-rule");
    this.smallCountryThresholdInput = document.getElementById("small-country-threshold");
    this.latterBonusDiceCb = document.getElementById("latter-handicap-rule");
    this.latterBonusDice2Cb = document.getElementById("latter-handicap-rule-2");
    this.cpuBalancedInitialBonusCb = document.getElementById(
      "cpu-balanced-initial-bonus-rule",
    );
    this.eightDiceAdjacentLimitCb = document.getElementById("eight-dice-adjacent-limit-rule");
    this.eightDiceCountLimitCb = document.getElementById("eight-dice-count-limit-rule");
    this.eightDiceCountLimitInput = document.getElementById("eight-dice-count-limit");

    // 現在のルール設定を保持（オンライン時にホストから受信した設定を使う）
    this.rules = {};
  }

  /**
   * 現在のルールを設定
   * @param {Object} rules - ルールオブジェクト
   */
  setRules(rules) {
    this.rules = { ...rules };
  }

  /**
   * 現在のルールを取得
   * @returns {Object}
   */
  getRules() {
    return { ...this.rules };
  }

  /**
   * 設定の編集可否を設定
   * @param {boolean} editable - 編集可能かどうか
   * @param {boolean} [checkRules=true] - ルールチェックボックスも考慮するか
   */
  setSettingsEditable(editable, checkRules = true) {
    document
      .querySelectorAll(
        ".rule-toggle, #great-power-threshold, #small-country-threshold, #eight-dice-count-limit, #latter-handicap-rule, label",
      )
      .forEach((element) => {
        element.classList.toggle("pointer-events-none", !editable);
      });
    document.querySelectorAll(".rule-toggle").forEach((element) => {
      element.disabled = !editable;
    });
    
    if (checkRules) {
      this.greatPowerThresholdInput.disabled =
        !editable || !this.greatPowerRuleCb.checked;
      this.smallCountryThresholdInput.disabled =
        !editable || !this.smallCountryRuleCb.checked;
      this.latterBonusDiceCb.disabled = !editable;
      this.latterBonusDice2Cb.disabled = !editable;
      this.cpuBalancedInitialBonusCb.disabled = !editable;
      this.eightDiceCountLimitInput.disabled =
        !editable || !this.eightDiceCountLimitCb.checked;
    } else {
      this.greatPowerThresholdInput.disabled = !editable;
      this.smallCountryThresholdInput.disabled = !editable;
      this.latterBonusDiceCb.disabled = !editable;
      this.latterBonusDice2Cb.disabled = !editable;
      this.cpuBalancedInitialBonusCb.disabled = !editable;
      this.eightDiceCountLimitInput.disabled = !editable;
    }
  }

  /**
   * 設定モーダルを表示
   * @param {boolean} [editable=false] - 設定を編集可能にするか
   */
  showSettingsModal(editable = false) {
    // 現在のルール設定をUIに反映（ホストから受信した設定を使用）
    if (this.rules) {
      if (this.rules.greatPower !== undefined) {
        this.greatPowerRuleCb.checked = this.rules.greatPower;
      }
      if (this.rules.smallCountryBonus !== undefined) {
        this.smallCountryRuleCb.checked = this.rules.smallCountryBonus;
      }
      if (this.rules.latterBonusDice !== undefined) {
        this.latterBonusDiceCb.checked = this.rules.latterBonusDice;
      }
      if (this.rules.latterBonusDice2 !== undefined) {
        this.latterBonusDice2Cb.checked = this.rules.latterBonusDice2;
      }
      if (this.rules.cpuBalancedInitialBonus !== undefined) {
        this.cpuBalancedInitialBonusCb.checked =
          this.rules.cpuBalancedInitialBonus;
      }
      if (this.rules.eightDiceAdjacentLimit !== undefined) {
        this.eightDiceAdjacentLimitCb.checked = this.rules.eightDiceAdjacentLimit;
      }
      if (this.rules.eightDiceCountLimit !== undefined) {
        this.eightDiceCountLimitCb.checked = this.rules.eightDiceCountLimit;
      }
      if (this.rules.greatPowerThreshold !== undefined) {
        this.greatPowerThresholdInput.value = this.rules.greatPowerThreshold;
      }
      if (this.rules.smallCountryThreshold !== undefined) {
        this.smallCountryThresholdInput.value = this.rules.smallCountryThreshold;
      }
      if (this.rules.eightDiceCountLimitValue !== undefined) {
        this.eightDiceCountLimitInput.value = this.rules.eightDiceCountLimitValue;
      }
    }
    
    this.syncRuleToggleInput(
      this.eightDiceCountLimitCb,
      this.eightDiceCountLimitInput,
    );
    this.setSettingsEditable(editable);
    this.settingsModalEl.classList.remove("hidden");
  }

  /**
   * 設定モーダルを非表示
   * @param {boolean} [checkHostSettings=true] - ホストの場合はルーム設定を保存するか
   * @param {function} [onCloseCallback] - 閉じるときのコールバック
   * @param {object} [context] - コールバック実行時のコンテキスト
   */
  hideSettingsModal(checkHostSettings = true, onCloseCallback = null, context = null) {
    this.settingsModalEl.classList.add("hidden");
    if (checkHostSettings && onCloseCallback && context) {
      onCloseCallback.call(context);
    }
  }

  setSelfPlayer(player) {
    if (!this.selfPlayerBadgeEl) return;
    this.selfPlayerBadgeEl.classList.remove("hidden");
    if (!player) {
      this.selfPlayerBadgeEl.textContent = "観戦者";
      this.selfPlayerBadgeEl.style.color = "#cbd5e1";
      return;
    }
    this.selfPlayerBadgeEl.textContent = `あなた: ${player.name}`;
    this.selfPlayerBadgeEl.style.color = player.color;
    this.selfPlayerBadgeEl.style.textShadow = "1px 1px 2px #000";
  }

  hideSelfPlayer() {
    if (this.selfPlayerBadgeEl) {
      this.selfPlayerBadgeEl.classList.add("hidden");
      this.selfPlayerBadgeEl.textContent = "";
    }
  }

  showGameStart(subtitle = "Dice Wars", onComplete = null) {
    if (!this.gameStartEl) {
      onComplete?.();
      return;
    }

    if (this.gameStartTimer !== null) {
      clearTimeout(this.gameStartTimer);
    }
    if (this.gameStartSubtitleEl) {
      this.gameStartSubtitleEl.textContent = subtitle;
    }

    this.gameStartEl.classList.remove("active");
    void this.gameStartEl.offsetWidth;
    this.gameStartEl.classList.add("active");

    this.gameStartTimer = setTimeout(() => {
      this.gameStartEl.classList.remove("active");
      this.gameStartTimer = null;
      onComplete?.();
    }, CONFIG.ui.turnChangeDisplayMs);
  }

  showTurnChange(player) {
    if (!this.turnChangeEl || !this.turnChangeNameEl) return;

    if (this.turnChangeTimer !== null) {
      clearTimeout(this.turnChangeTimer);
    }

    this.turnChangeNameEl.textContent = `${player.name}'s`;
    this.turnChangeNameEl.style.color = player.color;
    this.turnChangeEl.classList.remove("active");
    void this.turnChangeEl.offsetWidth;
    this.turnChangeEl.classList.add("active");

    this.turnChangeTimer = setTimeout(() => {
      this.turnChangeEl.classList.remove("active");
      this.turnChangeTimer = null;
    }, CONFIG.ui.turnChangeDisplayMs);
  }

  updateGameState(state, onReturnToTitle, canEndTurn = true, showCpuEvaluation = false) {
    if (state.phase === "gameover") {
      this.showGameResult(state, onReturnToTitle);
      this.endTurnBtn.style.display = "none";
      this.setEndTurnAvailability(false);
      return;
    }

    const curr = state.players[state.currentPlayerIndex];
    if (
      state.phase === "playing" &&
      curr &&
      this.lastTurnPlayerId !== null &&
      curr.id !== this.lastTurnPlayerId
    ) {
      this.showTurnChange(curr);
    }
    if (curr) this.lastTurnPlayerId = curr.id;

    this.turnInfoEl.replaceChildren();
    const turnLabel = document.createElement("span");
    turnLabel.style.color = curr.color;
    turnLabel.style.textShadow = "1px 1px 2px #000";
    turnLabel.textContent = `${curr.name}'s Turn`;
    this.turnInfoEl.appendChild(turnLabel);
    this.setEndTurnAvailability(state.phase === "playing" && canEndTurn);

    this.playerStatsEl.replaceChildren();
    const cpuEvaluation = showCpuEvaluation
      ? this.getSpectatorCpuEvaluation(state)
      : null;
    const orderedPlayers = Array.isArray(state.turnOrder)
      ? state.turnOrder
          .map((playerId) => state.players.find((player) => player.id === playerId))
          .filter(Boolean)
      : state.players;
    orderedPlayers.forEach((p) => {
      const terrs = state.getOwnedTerritories(p.id);
      if (terrs.length === 0) return;

      const maxConn = state.getMaxConnected(p.id);
      const totalDice = terrs.reduce((sum, t) => sum + t.dice, 0);

      const div = document.createElement("div");
      div.className = `flex justify-between items-center gap-4 mb-1 ${p.id === state.currentPlayerIndex ? "font-bold" : "opacity-70"}`;
      div.style.color = p.color;

      const nameRow = document.createElement("span");
      nameRow.textContent = p.name;
      if (
        state.rules.greatPower &&
        maxConn >= state.rules.greatPowerThreshold
      ) {
        const badge = document.createElement("span");
        badge.className = "bg-red-600 text-white text-xs px-2 py-0.5 rounded ml-2 shadow-sm border border-red-400";
        badge.textContent = "大国";
        nameRow.appendChild(badge);
      }
      if (
        state.rules.smallCountryBonus &&
        maxConn <= state.rules.smallCountryThreshold
      ) {
        const badge = document.createElement("span");
        badge.className = "bg-blue-600 text-white text-xs px-2 py-0.5 rounded ml-2 shadow-sm border border-blue-400";
        badge.textContent = "小国";
        nameRow.appendChild(badge);
      }

      const statsRow = document.createElement("span");
      statsRow.append("最大連続: ");
      const maxConnStrong = document.createElement("strong");
      maxConnStrong.textContent = String(maxConn);
      statsRow.appendChild(maxConnStrong);
      const diceDetails = document.createElement("span");
      diceDetails.className = "text-xs opacity-80";
      diceDetails.textContent = ` (${terrs.length}領土 / 🎲${totalDice}個)`;
      statsRow.appendChild(diceDetails);

      div.replaceChildren(nameRow, statsRow);
      if (cpuEvaluation) {
        div.append(" ");
        const evaluationRow = document.createElement("span");
        evaluationRow.className = "block text-xs text-yellow-300 mt-1";
        evaluationRow.textContent = `盤面評価: ${cpuEvaluation[p.id].toFixed(1)} pt`;
        div.appendChild(evaluationRow);
      }
      this.playerStatsEl.appendChild(div);
    });
  }

  getSpectatorCpuEvaluation(state) {
    const turnOrderKey = Array.isArray(state.turnOrder)
      ? state.turnOrder.join(",")
      : "";
    const rulesKey = state.rules
      ? [
          Boolean(state.rules.greatPower),
          state.rules.greatPowerThreshold ?? "",
          Boolean(state.rules.smallCountryBonus),
          state.rules.smallCountryThreshold ?? "",
          Boolean(state.rules.eightDiceAdjacentLimit),
          Boolean(state.rules.eightDiceCountLimit),
          state.rules.eightDiceCountLimitValue ?? "",
        ].join(",")
      : "";
    const territoriesKey = Array.isArray(state.territories)
      ? state.territories
          .map((territory) => `${territory.id}:${territory.owner}:${territory.dice}`)
          .join(",")
      : "";
    const evaluationKey = `${state.currentPlayerIndex}|${turnOrderKey}|${rulesKey}|${territoriesKey}`;
    if (
      this.cachedCpuEvaluationKey === evaluationKey &&
      this.cachedCpuEvaluation
    ) {
      return this.cachedCpuEvaluation;
    }
    const evaluation = getStandardCpuTurnAwarePowers(
      state,
      state.currentPlayerIndex,
    );
    this.cachedCpuEvaluationKey = evaluationKey;
    this.cachedCpuEvaluation = evaluation;
    return evaluation;
  }

  showGameResult(state, onReturnToTitle) {
    const winner = state.winner;
    this.quitModalEl.classList.add("hidden");
    this.endTurnBtn.style.display = "none";
    this.setEndTurnAvailability(false);
    this.gameResultWinnerEl.textContent = winner
      ? `${winner.name} の勝利！`
      : "試合終了";
    this.gameResultWinnerEl.style.color = winner?.color || "";

    const standings = state.players
      .map((player) => {
        const territories = state.getOwnedTerritories(player.id);
        return {
          player,
          territoryCount: territories.length,
          diceCount: territories.reduce(
            (total, territory) => total + territory.dice,
            0,
          ),
        };
      })
      .sort(
        (first, second) =>
          Number(second.player.id === winner?.id) -
            Number(first.player.id === winner?.id) ||
          second.territoryCount - first.territoryCount ||
          second.diceCount - first.diceCount,
      );

    this.gameResultPlayersEl.replaceChildren();
    standings.forEach(({ player, territoryCount, diceCount }, index) => {
      const item = document.createElement("li");
      item.className =
        "flex items-center justify-between gap-3 rounded bg-gray-700 px-3 py-2";
      const name = document.createElement("span");
      name.className = "font-bold";
      name.style.color = player.color;
      name.textContent = player.id === winner?.id
        ? `優勝　${player.name}`
        : `${index + 1}位　${player.name}`;
      const score = document.createElement("span");
      score.className = "shrink-0 text-sm text-gray-200";
      score.textContent = `${territoryCount}領土 / 🎲${diceCount}`;
      item.append(name, score);
      this.gameResultPlayersEl.appendChild(item);
    });

    document.getElementById("result-to-title-btn").onclick = onReturnToTitle;
    this.gameResultScreenEl.classList.remove("hidden");
  }

  showQuitError(message) {
    document.getElementById("quit-error").textContent = message;
  }

  showBattleStart(src, tgt, atkP, defP, animationMs) {
    document.getElementById("atk-player-name").innerText = atkP.name;
    document.getElementById("atk-player-name").style.color = atkP.color;
    document.getElementById("def-player-name").innerText = defP.name;
    document.getElementById("def-player-name").style.color = defP.color;
    document.getElementById("atk-dice-count").innerText = src.dice;
    document.getElementById("def-dice-count").innerText = tgt.dice;
    document.getElementById("atk-score").innerText = "...";
    document.getElementById("def-score").innerText = "...";
    document.getElementById("battle-result").innerText = "";

    if (this.battleAnimationTimer !== null) {
      clearTimeout(this.battleAnimationTimer);
    }
    if (this.battleHideTimer !== null) {
      clearTimeout(this.battleHideTimer);
      this.battleHideTimer = null;
    }
    this.battleModalEl.style.display = "block";
    this.battleModalEl.classList.add("dice-roll-anim");
    this.battleAnimationTimer = setTimeout(
      () => {
        this.battleModalEl.classList.remove("dice-roll-anim");
        this.battleAnimationTimer = null;
      },
      animationMs,
    );
  }

  showBattleEnd(atkScore, defScore, type, resultDisplayMs) {
    document.getElementById("atk-score").innerText = atkScore;
    document.getElementById("def-score").innerText = defScore;
    const resEl = document.getElementById("battle-result");

    if (type === "win") {
      resEl.innerText = "Attacker Wins!";
      resEl.style.color = "#2ecc71";
    } else if (type === "draw") {
      resEl.innerText = "Draw!";
      resEl.style.color = "#f1c40f";
    } else {
      resEl.innerText = "Defender Wins!";
      resEl.style.color = "#e74c3c";
    }

    if (this.battleHideTimer !== null) {
      clearTimeout(this.battleHideTimer);
    }
    this.battleHideTimer = setTimeout(() => {
      this.battleModalEl.style.display = "none";
      this.battleHideTimer = null;
    }, resultDisplayMs);
  }

  cancelBattleTimers() {
    if (this.battleAnimationTimer !== null) {
      clearTimeout(this.battleAnimationTimer);
      this.battleAnimationTimer = null;
    }
    if (this.battleHideTimer !== null) {
      clearTimeout(this.battleHideTimer);
      this.battleHideTimer = null;
    }
    this.battleModalEl.classList.remove("dice-roll-anim");
    this.battleModalEl.style.display = "none";
  }

  showInGameUI({ spectator = false } = {}) {
    this.lastTurnPlayerId = null;
    this.cachedCpuEvaluationKey = null;
    this.cachedCpuEvaluation = null;
    this.startScreenEl.style.display = "none";
    this.gameResultScreenEl.classList.add("hidden");
    this.settingsModalEl.classList.add("hidden");
    this.endTurnBtn.classList.remove("hidden");
    this.endTurnBtn.style.display = spectator ? "none" : "block";
    this.quitGameBtn.classList.remove("hidden");
    this.quitGameBtn.textContent = spectator ? "ゲーム退出" : "ゲーム終了";
    this.quitConfirmationTitleEl.textContent = spectator
      ? "ゲームから退出しますか？"
      : "ゲームを終了しますか？";
    this.inGameSettingsBtn.classList.remove("hidden");
  }

  resetToStartScreen() {
    this.cachedCpuEvaluationKey = null;
    this.cachedCpuEvaluation = null;
    this.cancelBattleTimers();
    this.hideSelfPlayer();
    if (this.gameStartTimer !== null) {
      clearTimeout(this.gameStartTimer);
      this.gameStartTimer = null;
    }
    this.gameStartEl?.classList.remove("active");
    if (this.turnChangeTimer !== null) {
      clearTimeout(this.turnChangeTimer);
      this.turnChangeTimer = null;
    }
    this.turnChangeEl?.classList.remove("active");
    this.quitModalEl.classList.add("hidden");
    this.gameResultScreenEl.classList.add("hidden");
    this.battleModalEl.style.display = "none";
    this.settingsModalEl.classList.add("hidden");

    this.endTurnBtn.classList.add("hidden");
    this.setEndTurnAvailability(false);
    this.quitGameBtn.classList.add("hidden");
    this.inGameSettingsBtn.classList.add("hidden");

    this.startScreenEl.style.display = "flex";
  }

  syncRuleToggleInput(checkbox, input) {
    input.disabled = !checkbox.checked;
    input.parentElement.style.display = checkbox.checked ? "flex" : "none";
  }

  setEndTurnAvailability(available) {
    this.endTurnBtn.disabled = !available;
    this.endTurnBtn.classList.toggle("end-turn-disabled", !available);
    this.endTurnBtn.setAttribute("aria-disabled", String(!available));
  }

  showStartMode() {
    this.startScreenEl.style.display = "flex";
    [
      this.modeSelectionEl,
      this.localSetupEl,
      this.onlineSetupEl,
      this.onlineLobbyEl,
      this.spectatorRoomsEl,
    ].forEach((element) => element.classList.add("hidden"));
    this.modeSelectionEl.classList.remove("hidden");
  }

  showLocalSetup() {
    this.hideStartPanels();
    this.localSetupEl.classList.remove("hidden");
  }

  showOnlineSetup() {
    this.hideStartPanels();
    this.onlineSetupEl.classList.remove("hidden");
  }

  showOnlineLobby(lobby) {
    this.hideStartPanels();
    this.onlineLobbyEl.classList.remove("hidden");
    this.showRoomCodeCopyStatus("");

    // ホストから受信したルール設定を保存
    if (lobby.rules) {
      this.rules = { ...lobby.rules };

      // 受信したルールでUIを即座に更新
      if (this.rules.greatPower !== undefined) {
        this.greatPowerRuleCb.checked = this.rules.greatPower;
      }
      if (this.rules.smallCountryBonus !== undefined) {
        this.smallCountryRuleCb.checked = this.rules.smallCountryBonus;
      }
      if (this.rules.latterBonusDice !== undefined) {
        this.latterBonusDiceCb.checked = this.rules.latterBonusDice;
      }
      if (this.rules.latterBonusDice2 !== undefined) {
        this.latterBonusDice2Cb.checked = this.rules.latterBonusDice2;
      }
      if (this.rules.cpuBalancedInitialBonus !== undefined) {
        this.cpuBalancedInitialBonusCb.checked =
          this.rules.cpuBalancedInitialBonus;
      }
      if (this.rules.eightDiceAdjacentLimit !== undefined) {
        this.eightDiceAdjacentLimitCb.checked = this.rules.eightDiceAdjacentLimit;
      }
      if (this.rules.eightDiceCountLimit !== undefined) {
        this.eightDiceCountLimitCb.checked = this.rules.eightDiceCountLimit;
      }
      if (this.rules.greatPowerThreshold !== undefined) {
        this.greatPowerThresholdInput.value = this.rules.greatPowerThreshold;
      }
      if (this.rules.smallCountryThreshold !== undefined) {
        this.smallCountryThresholdInput.value = this.rules.smallCountryThreshold;
      }
      if (this.rules.eightDiceCountLimitValue !== undefined) {
        this.eightDiceCountLimitInput.value = this.rules.eightDiceCountLimitValue;
      }
      // ルールUIの同期を更新
      this.syncRuleToggleInput(this.greatPowerRuleCb, this.greatPowerThresholdInput);
      this.syncRuleToggleInput(this.smallCountryRuleCb, this.smallCountryThresholdInput);
    } else {
      this.rules = {};
    }

    document.getElementById("room-code").innerText = lobby.roomId || "参加済み";
    document.getElementById("connection-status").innerText =
      lobby.role === "host" ? "ホストとして待機中" : "参加者として待機中";
    const list = document.getElementById("online-player-list");
    list.replaceChildren();
    lobby.players.forEach((player, index) => {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = player.name;
      const role = document.createElement("span");
      role.textContent = player.isAI
        ? "CPU"
        : index === 0
          ? "ホスト"
          : "参加者";
      item.append(name, role);
      list.appendChild(item);
    });

    const isHost = lobby.role === "host";
    const addCpuButton = document.getElementById("add-online-cpu-btn");
    const removeCpuButton = document.getElementById("remove-online-cpu-btn");
    document.getElementById("online-player-count").innerText =
      `${lobby.players.length}人`;
    addCpuButton.disabled = !isHost;
    removeCpuButton.disabled =
      !isHost || !lobby.players.some((player) => player.isAI);
    addCpuButton.title = "";
    document.getElementById("online-settings-btn").disabled = false;
    document.getElementById("start-online-btn").disabled =
      !isHost || lobby.players.length < 2;
    document.getElementById("start-online-btn").title =
      lobby.players.length >= 2 ? "" : "参加者が2人以上必要です";

    // ホストが設定したルールをUIに反映（参加者側で設定確認画面を開いたときに表示される）
    if (this.rules) {
      if (this.rules.greatPower !== undefined) {
        this.greatPowerRuleCb.checked = this.rules.greatPower;
      }
      if (this.rules.smallCountryBonus !== undefined) {
        this.smallCountryRuleCb.checked = this.rules.smallCountryBonus;
      }
      if (this.rules.greatPowerThreshold !== undefined) {
        this.greatPowerThresholdInput.value = this.rules.greatPowerThreshold;
      }
      if (this.rules.smallCountryThreshold !== undefined) {
        this.smallCountryThresholdInput.value = this.rules.smallCountryThreshold;
      }
      // ルールUIの同期を更新
      this.syncRuleToggleInput(this.greatPowerRuleCb, this.greatPowerThresholdInput);
      this.syncRuleToggleInput(this.smallCountryRuleCb, this.smallCountryThresholdInput);
    }
  }

  showOnlineError(message) {
    document.getElementById("online-error").innerText = message;
  }

  clearOnlineError() {
    document.getElementById("online-error").innerText = "";
  }

  showRoomCodeCopyStatus(message, isError = false) {
    const status = document.getElementById("room-code-copy-status");
    status.textContent = message;
    status.classList.toggle("text-red-300", isError);
    status.classList.toggle("text-green-300", !isError);
  }

  showSpectatorRooms(rooms) {
    this.hideStartPanels();
    this.spectatorRoomsEl.classList.remove("hidden");
    const list = document.getElementById("spectator-room-list");
    list.replaceChildren();

    if (rooms.length === 0) {
      const empty = document.createElement("li");
      empty.className = "text-gray-400 py-2";
      empty.innerText = "現在、観戦できる部屋はありません。";
      list.appendChild(empty);
      return;
    }

    rooms.forEach((room) => {
      const item = document.createElement("li");
      item.className = "spectator-room-item";
      const details = document.createElement("span");
      details.innerText = `${room.roomId} — ${room.players
        .map((player) => player.name)
        .join("、")} (${room.playerCount}人)`;
      const button = document.createElement("button");
      button.type = "button";
      button.className =
        "spectate-room-btn bg-purple-700 hover:bg-purple-600 text-white font-bold py-2 px-4 rounded";
      button.dataset.roomId = room.roomId;
      button.innerText = "観戦する";
      item.append(details, button);
      list.appendChild(item);
    });
  }

  showSpectatorError(message) {
    document.getElementById("spectator-error").innerText = message;
  }

  clearSpectatorError() {
    this.showSpectatorError("");
  }

  hideStartPanels() {
    [
      this.modeSelectionEl,
      this.localSetupEl,
      this.onlineSetupEl,
      this.onlineLobbyEl,
      this.spectatorRoomsEl,
    ].forEach((element) => element.classList.add("hidden"));
  }

  showRoomError(message = "ルームコードを確認してください。") {
    document.getElementById("room-error-message").innerText = message;
    this.roomErrorModalEl.classList.remove("hidden");
  }

  hideRoomError() {
    this.roomErrorModalEl.classList.add("hidden");
  }
}
