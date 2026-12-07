import { chooseStandardCpuAction } from "../ai/StandardCpu.js";

export class CpuTurnController {
  constructor(game, { getMode, delayMs = 350 } = {}) {
    this.game = game;
    this.getMode = getMode;
    this.delayMs = delayMs;
    this.timer = null;
    this.actionsThisTurn = 0;
    this.playerId = null;
  }

  cancel() {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.actionsThisTurn = 0;
    this.playerId = null;
  }

  schedule(state) {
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

    if (this.playerId !== player.id) {
      this.playerId = player.id;
      this.actionsThisTurn = 0;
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
    }, this.delayMs);
  }
}
