import { chooseStandardCpuAction } from "../ai/StandardCpu.js";

export class CpuTurnController {
  constructor(game, { getMode, delayMs = 350, turnChangeMs = 1400 } = {}) {
    this.game = game;
    this.getMode = getMode;
    this.delayMs = delayMs;
    this.turnChangeMs = turnChangeMs;
    this.timer = null;
    this.actionsThisTurn = 0;
    this.playerId = null;
    this.paused = false;
  }

  prime(state) {
    const player = state.players[state.currentPlayerIndex];
    this.playerId = player?.id ?? null;
    this.actionsThisTurn = 0;
  }

  pause() {
    this.paused = true;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  resume(state) {
    this.paused = false;
    this.schedule(state);
  }

  cancel() {
    this.paused = false;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.actionsThisTurn = 0;
    this.playerId = null;
  }

  schedule(state) {
    if (this.paused) return;
    const player = state.players[state.currentPlayerIndex];
    if (this.getMode() !== "local" || state.phase !== "playing") {
      this.cancel();
      return;
    }
    if (!player?.isAI) {
      this.cancel();
      return;
    }
    if (this.timer !== null) return;

    let startDelay = this.delayMs;
    if (this.playerId !== player.id) {
      this.playerId = player.id;
      this.actionsThisTurn = 0;
      startDelay += this.turnChangeMs;
    }

    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (
        this.getMode() !== "local" ||
        this.game.phase !== "playing" ||
        this.game.currentPlayerIndex !== player.id
      ) {
        return;
      }

      if (this.actionsThisTurn >= 40) {
        this.game.endTurn();
        return;
      }

      this.actionsThisTurn++;
      const action = chooseStandardCpuAction(this.game, player.id);
      if (action.type === "attack") {
        this.game.initiateBattle(
          this.game.territories[action.sourceTerritoryId],
          this.game.territories[action.targetTerritoryId],
        );
      } else {
        this.game.endTurn();
      }
    }, startDelay);
  }
}
