import { GAME_CONFIG, UI_CONFIG } from "../config/index.js";

export class BattleService {
  constructor(game) {
    this.game = game;
    this.selectionTimer = null;
    this.resolutionTimer = null;
    this.finishTimer = null;
  }

  cancelPendingTimers() {
    this.game.selectedTerritoryId = null;
    this.game.cpuBattleTargetTerritoryId = null;
    if (this.selectionTimer !== null) {
      clearTimeout(this.selectionTimer);
      this.selectionTimer = null;
    }
    if (this.resolutionTimer !== null) {
      clearTimeout(this.resolutionTimer);
      this.resolutionTimer = null;
    }
    if (this.finishTimer !== null) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
  }

  initiate(source, target) {
    const game = this.game;
    game.phase = "battling";

    const startBattle = () => {
      game.selectedTerritoryId = null;
      game.cpuBattleTargetTerritoryId = null;
      game.notifyStateChange();
      game.onBattleStart?.(
        source,
        target,
        game.players[source.owner],
        game.players[target.owner],
      );

      if (game.resolveBattlesImmediately) {
        this.resolve(source, target);
        return;
      }

      this.resolutionTimer = setTimeout(() => {
        this.resolutionTimer = null;
        this.resolve(source, target);
      }, UI_CONFIG.battleAnimationMs);
    };

    if (game.players[source.owner]?.isAI && !game.resolveBattlesImmediately) {
      game.selectedTerritoryId = source.id;
      game.cpuBattleTargetTerritoryId = target.id;
      game.notifyStateChange();
      this.selectionTimer = setTimeout(() => {
        this.selectionTimer = null;
        startBattle();
      }, UI_CONFIG.battleSelectionMs);
    } else {
      game.selectedTerritoryId = null;
      game.cpuBattleTargetTerritoryId = null;
      startBattle();
    }
  }

  resolve(source, target) {
    const game = this.game;
    const attackerRoll = game.rollDice(source.dice);
    const defenderRoll = game.rollDice(target.dice);

    let resultType;
    if (attackerRoll > defenderRoll) {
      resultType = "win";
      target.owner = source.owner;
      target.dice = source.dice - 1;
      source.dice = 1;
      if (
        game.rules.greatPower &&
        game.getMaxConnected(source.owner) >= game.rules.greatPowerThreshold
      ) {
        game.getOwnedTerritories(source.owner).forEach((territory) => {
          if (territory.dice > GAME_CONFIG.greatPowerMaxDicePerTerritory) {
            territory.dice = GAME_CONFIG.greatPowerMaxDicePerTerritory;
          }
        });
      }
      game.enforceEightDiceAdjacentLimit(source.owner);
    } else if (attackerRoll === defenderRoll) {
      resultType = "draw";
      source.dice = Math.max(1, Math.floor(source.dice / 2));
      target.dice = Math.max(1, Math.floor(target.dice / 2));
    } else {
      resultType = "lose";
      source.dice = Math.max(1, Math.ceil(source.dice / 2));
    }

    if (game.onBattleEnd) {
      Promise.resolve(
        game.onBattleEnd(attackerRoll, defenderRoll, resultType),
      ).catch((error) => {
        console.error("Battle end callback error:", error);
      });
    }

    const finishBattle = () => {
      game.phase = "playing";
      game.selectedTerritoryId = null;
      game.cpuBattleTargetTerritoryId = null;
      game.checkWinCondition();
      game.notifyStateChange();
    };

    if (game.resolveBattlesImmediately) {
      finishBattle();
      return;
    }

    this.finishTimer = setTimeout(() => {
      this.finishTimer = null;
      finishBattle();
    }, UI_CONFIG.battleResultDisplayMs);
  }
}
