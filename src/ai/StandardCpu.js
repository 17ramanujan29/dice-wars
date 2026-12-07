import { GAME_CONFIG } from "../config/index.js";
import { CPU_PROFILE_WEIGHTS } from "./cpu-profile.js";

export const STANDARD_CPU_PROFILE = Object.freeze({
  name: "standard",
  weights: CPU_PROFILE_WEIGHTS,
});

const MAX_FULLY_EVALUATED_ATTACKS = 1;
const MAX_BALANCE_ACTIONS_PER_TURN = 2;
const combatProbabilityCache = new Map();
const reinforcementCache = new WeakMap();

function getRollDistribution(diceCount) {
  let distribution = [1];
  for (let dice = 0; dice < diceCount; dice++) {
    const next = Array(distribution.length + GAME_CONFIG.diceSides).fill(0);
    for (let sum = 0; sum < distribution.length; sum++) {
      for (let roll = 1; roll <= GAME_CONFIG.diceSides; roll++) {
        next[sum + roll] += distribution[sum] / GAME_CONFIG.diceSides;
      }
    }
    distribution = next;
  }
  return distribution;
}

export function getBattleOutcomeProbabilities(attackerDice, defenderDice) {
  const cacheKey = `${attackerDice}:${defenderDice}`;
  const cached = combatProbabilityCache.get(cacheKey);
  if (cached) return cached;

  const attackerRolls = getRollDistribution(attackerDice);
  const defenderRolls = getRollDistribution(defenderDice);
  let win = 0;
  let draw = 0;
  let loss = 0;
  for (let attackerScore = 0; attackerScore < attackerRolls.length; attackerScore++) {
    for (let defenderScore = 0; defenderScore < defenderRolls.length; defenderScore++) {
      const probability = attackerRolls[attackerScore] * defenderRolls[defenderScore];
      if (attackerScore > defenderScore) win += probability;
      else if (attackerScore === defenderScore) draw += probability;
      else loss += probability;
    }
  }

  const result = { win, draw, loss };
  combatProbabilityCache.set(cacheKey, result);
  return result;
}

function getOwned(territories, playerId) {
  return territories.filter((territory) => territory.owner === playerId);
}

function getReinforcementRules(game, playerId, territories) {
  const view = Object.create(game);
  view.territories = territories;
  return {
    count: view.getReinforcementCount(playerId),
    maxDice: view.getReinforcementMaxDice(playerId),
  };
}

function addToHistogram(histogram, diceCount, delta) {
  const next = [...histogram];
  next[diceCount] += delta;
  return next;
}

function reinforceFocalTerritory(initialDice, otherDice, reinforcementCount, maxDice) {
  const histogram = Array(maxDice + 1).fill(0);
  for (const dice of otherDice) histogram[dice]++;

  let states = new Map([[`${initialDice}|${histogram.join(",")}`, 1]]);
  for (let step = 0; step < reinforcementCount; step++) {
    const nextStates = new Map();
    const addState = (focalDice, nextHistogram, probability) => {
      const key = `${focalDice}|${nextHistogram.join(",")}`;
      nextStates.set(key, (nextStates.get(key) || 0) + probability);
    };

    for (const [key, stateProbability] of states) {
      const separator = key.indexOf("|");
      const focalDice = Number(key.slice(0, separator));
      const currentHistogram = key
        .slice(separator + 1)
        .split(",")
        .map(Number);
      let eligible = focalDice < maxDice ? 1 : 0;
      for (let dice = 1; dice < maxDice; dice++) {
        eligible += currentHistogram[dice];
      }

      if (eligible === 0) {
        addState(focalDice, currentHistogram, stateProbability);
        continue;
      }
      if (focalDice < maxDice) {
        addState(focalDice + 1, currentHistogram, stateProbability / eligible);
      }
      for (let dice = 1; dice < maxDice; dice++) {
        const count = currentHistogram[dice];
        if (!count) continue;
        const changed = addToHistogram(currentHistogram, dice, -1);
        changed[dice + 1]++;
        addState(focalDice, changed, stateProbability * count / eligible);
      }
    }
    states = nextStates;
  }

  const finalDistribution = Array(maxDice + 1).fill(0);
  for (const [key, probability] of states) {
    const focalDice = Number(key.slice(0, key.indexOf("|")));
    finalDistribution[focalDice] += probability;
  }
  return finalDistribution;
}

export function getExpectedReinforcementDistribution(game, playerId, territories = game.territories) {
  const owned = getOwned(territories, playerId);
  const { count, maxDice } = getReinforcementRules(game, playerId, territories);
  const cacheKey = `${playerId}:${count}:${maxDice}:${owned
    .map((territory) => `${territory.id}.${territory.dice}`)
    .sort()
    .join(",")}`;
  let cache = reinforcementCache.get(game);
  if (!cache) {
    cache = new Map();
    reinforcementCache.set(game, cache);
  }
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const groupedDistributions = new Map();
  const result = new Map();
  for (const territory of owned) {
    if (!groupedDistributions.has(territory.dice)) {
      groupedDistributions.set(
        territory.dice,
        reinforceFocalTerritory(
          territory.dice,
          owned
            .filter((other) => other.id !== territory.id)
            .map((other) => other.dice),
          count,
          maxDice,
        ),
      );
    }
    result.set(territory.id, groupedDistributions.get(territory.dice));
  }

  cache.set(cacheKey, result);
  return result;
}

function getReinforcementValue(game, playerId, territory, distribution, profile) {
  const before = territory.dice;
  let expectedIncrease = 0;
  for (let dice = before; dice < distribution.length; dice++) {
    expectedIncrease += (dice - before) * distribution[dice];
  }
  return expectedIncrease * profile.weights.die * profile.weights.reinforcement;
}

function getConnectivityShares(game, playerId, territories, reinforcementValue) {
  const owned = getOwned(territories, playerId);
  if (owned.length === 0) return new Map();

  const fullCount = getReinforcementRules(game, playerId, territories).count;
  const marginal = new Map();
  let totalMarginal = 0;
  for (const territory of owned) {
    const without = getReinforcementRules(
      game,
      playerId,
      territories.filter((candidate) => candidate.id !== territory.id),
    ).count;
    const contribution = Math.max(0, fullCount - without);
    marginal.set(territory.id, contribution);
    totalMarginal += contribution;
  }

  if (totalMarginal === 0) {
    for (const territory of owned) marginal.set(territory.id, 1);
    totalMarginal = owned.length;
  }

  const shares = new Map();
  for (const territory of owned) {
    shares.set(territory.id, marginal.get(territory.id) / totalMarginal);
  }

  // Split the expected reinforcement value between where dice are likely to land
  // and the territories that preserve the connected reinforcement budget.
  const attributed = new Map();
  const totalValue = [...reinforcementValue.values()].reduce(
    (sum, value) => sum + value,
    0,
  );
  for (const territory of owned) {
    attributed.set(territory.id, totalValue * shares.get(territory.id));
  }
  return attributed;
}

function getAttackOptions(game, territories, attackerId, profile) {
  const attacksByTarget = new Map();

  for (const source of getOwned(territories, attackerId)) {
    if (source.dice <= GAME_CONFIG.minDiceToAttack) continue;
    for (const target of territories) {
      if (
        target.owner === attackerId ||
        !game.areAdjacent(source, target)
      ) {
        continue;
      }
      const probabilities = getBattleOutcomeProbabilities(source.dice, target.dice);
      const attractiveness =
        probabilities.win * (1 + target.dice * 0.25) *
        Math.max(0.05, profile.weights.attackOpportunity);
      const option = { source, target, probabilities, attractiveness };
      if (!attacksByTarget.has(target.id)) attacksByTarget.set(target.id, []);
      attacksByTarget.get(target.id).push(option);
    }
  }
  return { attacksByTarget };
}

function getTerritoryRisk(game, territories, profile) {
  const riskByTerritory = new Map(territories.map((territory) => [territory.id, 0]));
  for (const attacker of game.players) {
    const { attacksByTarget } = getAttackOptions(game, territories, attacker.id, profile);
    const attacks = [...attacksByTarget.values()].flat();
    const totalAttractiveness = attacks.reduce(
      (total, option) => total + option.attractiveness,
      profile.weights.passAttractiveness,
    );
    if (totalAttractiveness <= 0) continue;

    for (const [targetId, options] of attacksByTarget) {
      if (options[0]?.target.owner === attacker.id) continue;
      const attackedAndWon = options.reduce(
        (total, option) =>
          total +
          (option.attractiveness / totalAttractiveness) *
            option.probabilities.win,
        0,
      );
      riskByTerritory.set(
        targetId,
        1 -
          (1 - (riskByTerritory.get(targetId) || 0)) *
            (1 - attackedAndWon),
      );
    }
  }
  return riskByTerritory;
}

function getTerritoryAdjacency(game, territories) {
  const adjacency = new Map(territories.map((territory) => [territory.id, []]));
  for (let first = 0; first < territories.length; first++) {
    for (let second = first + 1; second < territories.length; second++) {
      if (!game.areAdjacent(territories[first], territories[second])) continue;
      adjacency.get(territories[first].id).push(territories[second].id);
      adjacency.get(territories[second].id).push(territories[first].id);
    }
  }
  return adjacency;
}

function getConnectedComponents(territoryIds, adjacency, excludedId = null) {
  const remaining = new Set(
    territoryIds.filter((territoryId) => territoryId !== excludedId),
  );
  const components = [];
  while (remaining.size > 0) {
    const first = remaining.values().next().value;
    const queue = [first];
    const component = [];
    remaining.delete(first);
    while (queue.length > 0) {
      const current = queue.pop();
      component.push(current);
      for (const neighbor of adjacency.get(current) || []) {
        if (!remaining.has(neighbor)) continue;
        remaining.delete(neighbor);
        queue.push(neighbor);
      }
    }
    components.push(component);
  }
  return components;
}

function getPlayerGraphAnalysis(
  game,
  territories,
  playerId,
  adjacency = getTerritoryAdjacency(game, territories),
) {
  const owned = getOwned(territories, playerId);
  const territoriesById = new Map(
    territories.map((territory) => [territory.id, territory]),
  );
  const ownedIds = owned.map((territory) => territory.id);
  const components = getConnectedComponents(ownedIds, adjacency);
  const maxConnected = components.reduce(
    (maximum, component) => Math.max(maximum, component.length),
    0,
  );
  const bottleneckByTerritory = new Map();
  for (const territory of owned) {
    const without = getConnectedComponents(
      ownedIds,
      adjacency,
      territory.id,
    );
    const maxWithout = without.reduce(
      (maximum, component) => Math.max(maximum, component.length),
      0,
    );
    const addedComponents = Math.max(0, without.length - components.length);
    bottleneckByTerritory.set(
      territory.id,
      Math.max(
        0,
        maxConnected / Math.max(1, owned.length) -
          maxWithout / Math.max(1, owned.length - 1),
      ) +
        addedComponents / Math.max(1, owned.length),
    );
  }

  const maxDegree = Math.max(
    1,
    ...[...adjacency.values()].map((neighbors) => neighbors.length),
  );
  const maxConnectedRatio = maxConnected / Math.max(1, owned.length);
  const boundaryEdges = owned.reduce(
    (total, territory) =>
      total +
      (adjacency.get(territory.id) || []).filter(
        (neighborId) => territoriesById.get(neighborId)?.owner !== playerId,
      ).length,
    0,
  );
  const internalEdges = owned.reduce(
    (total, territory) =>
      total +
      (adjacency.get(territory.id) || []).filter(
        (neighborId) => territoriesById.get(neighborId)?.owner === playerId,
      ).length,
    0,
  ) / 2;
  const isolatedTerritories = components.reduce(
    (total, component) => total + (component.length === 1 ? 1 : 0),
    0,
  );
  const routesByTerritory = new Map();
  const frontierByTerritory = new Map();

  for (const territory of owned) {
    const enemyNeighbors = (adjacency.get(territory.id) || [])
      .map((neighborId) => territoriesById.get(neighborId))
      .filter((neighbor) => neighbor && neighbor.owner !== playerId);
    frontierByTerritory.set(
      territory.id,
      enemyNeighbors.length / Math.max(1, adjacency.get(territory.id).length),
    );
    const reachableBeyondBoundary = new Set();
    let routeValue = 0;
    if (territory.dice > GAME_CONFIG.minDiceToAttack) {
      for (const enemy of enemyNeighbors) {
        const win = getBattleOutcomeProbabilities(
          territory.dice,
          enemy.dice,
        ).win;
        for (const nextId of adjacency.get(enemy.id) || []) {
          const next = territoriesById.get(nextId);
          if (
            !next ||
            next.owner === playerId ||
            next.id === enemy.id ||
            enemyNeighbors.some((neighbor) => neighbor.id === next.id)
          ) {
            continue;
          }
          if (reachableBeyondBoundary.has(next.id)) continue;
          reachableBeyondBoundary.add(next.id);
          routeValue += win / Math.max(1, next.dice);
        }
      }
    }
    routesByTerritory.set(
      territory.id,
      Math.min(1, routeValue / Math.max(1, territories.length)),
    );
  }

  return {
    adjacency,
    owned,
    components,
    maxConnected,
    maxConnectedRatio,
    componentCount: components.length,
    isolatedTerritories,
    boundaryEdges,
    internalEdges,
    bottleneckByTerritory,
    frontierByTerritory,
    routesByTerritory,
    centralityByTerritory: new Map(
      owned.map((territory) => [
        territory.id,
        (adjacency.get(territory.id)?.length || 0) / maxDegree,
      ]),
    ),
  };
}

export function getPlayerBoardFeatures(game, playerId) {
  const graph = getPlayerGraphAnalysis(game, game.territories, playerId);
  const ownedCount = graph.owned.length;
  return {
    territoryCount: ownedCount,
    totalDice: graph.owned.reduce((total, territory) => total + territory.dice, 0),
    maxConnected: graph.maxConnected,
    maxConnectedRatio: graph.maxConnectedRatio,
    componentCount: graph.componentCount,
    isolatedTerritories: graph.isolatedTerritories,
    boundaryEdges: graph.boundaryEdges,
    internalEdges: graph.internalEdges,
    boundaryRatio:
      graph.boundaryEdges /
      Math.max(1, graph.boundaryEdges + graph.internalEdges * 2),
    bottleneckTerritories: [...graph.bottleneckByTerritory.values()].filter(
      (value) => value > 0,
    ).length,
    attackRouteValue: [...graph.routesByTerritory.values()].reduce(
      (total, value) => total + value,
      0,
    ),
  };
}

function getPlayerTerritoryValues(
  game,
  territories,
  playerId,
  profile,
  risks = getTerritoryRisk(game, territories, profile),
  graph = getPlayerGraphAnalysis(game, territories, playerId),
) {
  const { owned } = graph;
  const expectedDistributions = getExpectedReinforcementDistribution(
    game,
    playerId,
    territories,
  );
  const localReinforcementValue = new Map();
  for (const territory of owned) {
    localReinforcementValue.set(
      territory.id,
      getReinforcementValue(
        game,
        playerId,
        territory,
        expectedDistributions.get(territory.id),
        profile,
      ),
    );
  }
  const connectivityValue = getConnectivityShares(
    game,
    playerId,
    territories,
    localReinforcementValue,
  );
  const { attacksByTarget } = getAttackOptions(game, territories, playerId, profile);
  const attackBySource = new Map();
  for (const options of attacksByTarget.values()) {
    for (const option of options) {
      if (option.source.owner !== playerId) continue;
      const score =
        option.probabilities.win *
          (1 + option.target.dice * 0.25) -
        option.probabilities.loss *
          Math.max(0, option.source.dice - Math.ceil(option.source.dice / 2));
      attackBySource.set(
        option.source.id,
        Math.max(attackBySource.get(option.source.id) || 0, score),
      );
    }
  }

  const values = new Map();
  for (const territory of owned) {
    const survival = 1 - (risks.get(territory.id) || 0);
    const defenseValue =
      (profile.weights.territoryControl +
        territory.dice * profile.weights.die) *
      profile.weights.survivalValue;
    const offenseValue =
      Math.max(0, attackBySource.get(territory.id) || 0) *
      profile.weights.attackOpportunity;
    const reinforcement =
      (localReinforcementValue.get(territory.id) || 0) *
        (1 - profile.weights.reinforcementAttribution) +
      (connectivityValue.get(territory.id) || 0) *
        profile.weights.reinforcementAttribution;
    const geographyValue =
      (graph.bottleneckByTerritory.get(territory.id) || 0) *
        profile.weights.bottleneck *
        survival +
      (graph.frontierByTerritory.get(territory.id) || 0) *
        profile.weights.frontier *
        (1 - 2 * (risks.get(territory.id) || 0)) +
      (graph.centralityByTerritory.get(territory.id) || 0) *
        profile.weights.centrality *
        survival +
      (graph.routesByTerritory.get(territory.id) || 0) *
        profile.weights.attackRoute *
        survival;
    values.set(
      territory.id,
      defenseValue * survival +
        offenseValue +
        reinforcement * survival +
        geographyValue,
    );
  }

  const cohesionValue =
    (graph.maxConnectedRatio -
      (graph.componentCount - 1) / Math.max(1, owned.length)) *
    profile.weights.cohesion;
  if (owned.length > 0 && cohesionValue !== 0) {
    const share = cohesionValue / owned.length;
    for (const territory of owned) {
      values.set(territory.id, values.get(territory.id) + share);
    }
  }
  return values;
}

function getPlayerEvaluation(game, territories, profile) {
  const risks = getTerritoryRisk(game, territories, profile);
  const adjacency = getTerritoryAdjacency(game, territories);
  const territoryValues = game.players.map((player) =>
    getPlayerTerritoryValues(
      game,
      territories,
      player.id,
      profile,
      risks,
      getPlayerGraphAnalysis(game, territories, player.id, adjacency),
    ),
  );
  const powers = territoryValues.map((values) =>
    [...values.values()].reduce((sum, value) => sum + value, 0),
  );
  return { powers, territoryValues };
}

export function getStandardCpuPlayerPowers(
  game,
  profile = STANDARD_CPU_PROFILE,
) {
  return getPlayerEvaluation(game, game.territories, profile).powers;
}

const INITIAL_BALANCE_ROLLOUTS = 2;

export function getStandardCpuTurnAwarePowers(
  game,
  startingPlayerId = game.currentPlayerIndex,
  profile = STANDARD_CPU_PROFILE,
) {
  const playerCount = game.players.length;
  const totalPowers = Array(playerCount).fill(0);

  for (let rollout = 0; rollout < INITIAL_BALANCE_ROLLOUTS; rollout++) {
    let board = makeBoard(game, new Map());
    let gameOver = false;

    for (let offset = 0; offset < playerCount; offset++) {
      let randomState =
        ((rollout + 1) * 104729 + (offset + 1) * 13007) % 2147483647;
      const random = () => {
        randomState = (randomState * 48271) % 2147483647;
        return randomState / 2147483647;
      };
      const playerId = (startingPlayerId + offset) % playerCount;
      if (getOwned(board.territories, playerId).length === 0) continue;

      let turnEnded = false;
      for (
        let actionCount = 0;
        actionCount < MAX_BALANCE_ACTIONS_PER_TURN;
        actionCount++
      ) {
        const turn = Object.create(board);
        turn.currentPlayerIndex = playerId;
        turn.phase = "playing";
        const action = chooseStandardCpuAction(turn, playerId, profile);
        if (action.type !== "attack") {
          turnEnded = true;
          break;
        }

        const source = turn.territories[action.sourceTerritoryId];
        const target = turn.territories[action.targetTerritoryId];
        const probabilities = getBattleOutcomeProbabilities(source.dice, target.dice);
        const draw = random();
        const outcome =
          draw < probabilities.win
            ? "win"
            : draw < probabilities.win + probabilities.draw
              ? "draw"
              : "loss";
        board = applyBattleOutcome(turn, source.id, target.id, outcome);

        gameOver =
          new Set(board.territories.map((territory) => territory.owner)).size <= 1;
        if (gameOver) break;
      }

      if (gameOver) break;
      if (!turnEnded && getOwned(board.territories, playerId).length > 0) {
        turnEnded = true;
      }
      if (turnEnded) {
        const reinforcedBoard = makeBoard(board, new Map());
        reinforcedBoard.random = random;
        reinforcedBoard.distributeReinforcements(playerId);
        board = reinforcedBoard;
      }
    }

    getStandardCpuPlayerPowers(board, profile).forEach((power, id) => {
      totalPowers[id] += power / INITIAL_BALANCE_ROLLOUTS;
    });
  }

  return totalPowers;
}

function getThreatWeights(powers, playerId, focus) {
  const opponents = powers
    .map((power, id) => ({ id, power }))
    .filter((entry) => entry.id !== playerId);
  const total = opponents.reduce((sum, opponent) => sum + opponent.power, 0);
  if (opponents.length === 0) return new Map();

  return new Map(
    opponents.map(({ id, power }) => [
      id,
      (1 - focus) / opponents.length +
        focus * (total > 0 ? power / total : 1 / opponents.length),
    ]),
  );
}

function makeBoard(game, changes) {
  const board = Object.create(game);
  board.territories = game.territories.map((territory) => ({
    ...territory,
    ...(changes.get(territory.id) || {}),
  }));
  return board;
}

function applyBattleOutcome(game, sourceId, targetId, outcome) {
  const source = game.territories[sourceId];
  const target = game.territories[targetId];
  const sourceDice = source.dice;
  const changes = new Map();

  if (outcome === "win") {
    changes.set(sourceId, { dice: 1 });
    changes.set(targetId, {
      owner: source.owner,
      dice: sourceDice - 1,
    });
  } else if (outcome === "draw") {
    changes.set(sourceId, {
      dice: Math.max(1, Math.floor(sourceDice / 2)),
    });
    changes.set(targetId, {
      dice: Math.max(1, Math.floor(target.dice / 2)),
    });
  } else {
    changes.set(sourceId, {
      dice: Math.max(1, Math.ceil(sourceDice / 2)),
    });
  }
  const board = makeBoard(game, changes);
  if (outcome === "win") {
    if (
      board.rules.greatPower &&
      board.getMaxConnected(source.owner) >= board.rules.greatPowerThreshold
    ) {
      board.getOwnedTerritories(source.owner).forEach((territory) => {
        if (territory.dice > GAME_CONFIG.greatPowerMaxDicePerTerritory) {
          territory.dice = GAME_CONFIG.greatPowerMaxDicePerTerritory;
        }
      });
    }
    board.enforceEightDiceAdjacentLimit(source.owner);
  }
  return board;
}

function getUtilityFromPowers(powers, playerId, threatWeights, profile) {
  let utility = powers[playerId];
  for (const [opponentId, weight] of threatWeights) {
    utility -=
      profile.weights.opponentImpact * weight * powers[opponentId];
  }
  return utility;
}

function getOutcomeUtility(
  game,
  territories,
  affectedPlayerIds,
  powersBefore,
  playerId,
  threatWeights,
  profile,
) {
  const board = Object.create(game);
  board.territories = territories;
  const risks = getTerritoryRisk(board, territories, profile);
  const powersAfter = [...powersBefore];
  for (const affectedPlayerId of affectedPlayerIds) {
    const values = getPlayerTerritoryValues(
      board,
      territories,
      affectedPlayerId,
      profile,
      risks,
    );
    powersAfter[affectedPlayerId] = [...values.values()].reduce(
      (sum, value) => sum + value,
      0,
    );
  }
  return getUtilityFromPowers(powersAfter, playerId, threatWeights, profile);
}

/**
 * @returns {{
 *   type: "attack",
 *   sourceTerritoryId: number,
 *   targetTerritoryId: number,
 *   expectedUtility: number
 * } | { type: "end-turn", expectedUtility: number }}
 */
export function chooseStandardCpuAction(game, playerId = game.currentPlayerIndex, profile = STANDARD_CPU_PROFILE) {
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

  // Keep the full outcome simulation bounded for the online worker budget.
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
        ) -
          baseline);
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
