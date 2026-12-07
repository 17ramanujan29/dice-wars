import { CONFIG } from "../config/index.js";

export function showBattleStart(ui, battle) {
  ui.setEndTurnAvailability(false);
  ui.showBattleStart(
    battle.source,
    battle.target,
    battle.attacker,
    battle.defender,
    CONFIG.ui.battleAnimationMs,
  );
}

export function showBattleEnd(ui, battle) {
  ui.showBattleEnd(
    battle.attackerScore,
    battle.defenderScore,
    battle.resultType,
    CONFIG.ui.battleResultDisplayMs,
  );
}
