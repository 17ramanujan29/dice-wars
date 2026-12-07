import { GAME_CONFIG } from "../config/index.js";
import {
  STANDARD_CPU_PROFILE,
  getBattleOutcomeProbabilities,
  getOwned,
  getPlayerEvaluation,
  getThreatWeights,
  getUtilityFromPowers,
  applyBattleOutcome,
  getOutcomeUtility,
} from "./StandardCpu.js";

const MAX_FULLY_EVALUATED_ATTACKS = 1;

/**
 * @returns {{type: "attack", sourceTerritoryId: number, targetTerritoryId: number, expectedUtility: number} | {type: "end-turn", expectedUtility: number}}
 */
export function chooseStandardCpuAction(
  game,
  playerId = game.currentPlayerIndex,
  profile = STANDARD_CPU_PROFILE,
) {
  if (
    game.phase !== "playing" ||
    game.currentPlayerIndex !== playerId ||
    !game.players[playerId]
  ) {
    return { type: "end-turn", expectedUtility: 0 };
  }

  const { powers: powersBefore, territoryValues } = getPlayerEvaluation(
    game,
    game.territories,
    profile,
  );
  const threatWeights = getThreatWeights(
    powersBefore,
    playerId,
    profile.weights.threatFocus,
  );
  const baseline = getUtilityFromPowers(
    powersBefore,
    playerId,
    threatWeights,
    profile,
  );
  let bestAction = { type: "end-turn", expectedUtility: 0 };
  const attackCandidates = [];

  for (const source of getOwned(game.territories, playerId)) {
    if (source.dice <= GAME_CONFIG.minDiceToAttack) continue;
    for (const target of game.territories) {
      if (target.owner === playerId || !game.areAdjacent(source, target)) continue;
      const probabilities = getBattleOutcomeProbabilities(source.dice, target.dice);
      const sourceLoss = Math.max(0, source.dice - Math.ceil(source.dice / 2));
      const drawLoss =
        Math.max(0, source.dice - Math.floor(source.dice / 2)) +
        Math.max(0, target.dice - Math.floor(target.dice / 2));
      const targetValue = territoryValues[target.owner].get(target.id) || 0;
      const quickScore =
        probabilities.win *
          (targetValue + source.dice * profile.weights.die) -
        probabilities.loss * sourceLoss * profile.weights.die -
        probabilities.draw * drawLoss * profile.weights.die;
      attackCandidates.push({ source, target, probabilities, quickScore });
    }
  }

  attackCandidates.sort((first, second) => second.quickScore - first.quickScore);
  for (const { source, target, probabilities } of attackCandidates.slice(
    0,
    MAX_FULLY_EVALUATED_ATTACKS,
  )) {
    const outcomes = [
      ["win", probabilities.win],
      ["draw", probabilities.draw],
      ["loss", probabilities.loss],
    ];
    let expectedUtility = 0;
    for (const [outcome, probability] of outcomes) {
      if (probability === 0) continue;
      const board = applyBattleOutcome(game, source.id, target.id, outcome);
      expectedUtility +=
        probability *
        (getOutcomeUtility(
          board,
          board.territories,
          outcome === "loss"
            ? [playerId]
            : [...new Set([playerId, target.owner])],
          powersBefore,
          playerId,
          threatWeights,
          profile,
        ) - baseline);
    }
    if (expectedUtility > bestAction.expectedUtility) {
      bestAction = {
        type: "attack",
        sourceTerritoryId: source.id,
        targetTerritoryId: target.id,
        expectedUtility,
      };
    }
  }
  return bestAction;
}
