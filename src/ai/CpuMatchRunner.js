import { GAME_CONFIG } from "../config/index.js";
import { GameController } from "../core/GameController.js";
import { chooseStandardCpuAction, STANDARD_CPU_PROFILE } from "./StandardCpu.js";
import { createSeededRandom } from "./CpuRandom.js";

export { createSeededRandom };

function validateProfile(profile) {
  if (!profile || typeof profile.name !== "string" || !profile.weights) {
    throw new TypeError("Each CPU profile must have a name and weights");
  }
  for (const key of Object.keys(STANDARD_CPU_PROFILE.weights)) {
    if (!Number.isFinite(profile.weights[key]) || profile.weights[key] < 0) {
      throw new TypeError(`CPU profile weight "${key}" must be a non-negative number`);
    }
  }
}

function captureBoard(game) {
  return {
    currentPlayerId: game.currentPlayerIndex,
    territories: game.territories.map(({ id, owner, dice }) => ({ id, owner, dice })),
  };
}

function captureMap(game) {
  return game.territories.map((territory) => ({
    id: territory.id,
    neighbors: game.territories
      .filter((candidate) => candidate.id !== territory.id && game.areAdjacent(territory, candidate))
      .map((candidate) => candidate.id),
  }));
}

function getPlayerResults(game, winnerId) {
  const territoriesByPlayer = game.players.map((player) => game.getOwnedTerritories(player.id));
  const totalTerritories = game.territories.length;
  return game.players.map((player, id) => {
    const territories = territoriesByPlayer[id];
    return {
      playerId: player.id,
      profile: player.cpuProfile,
      territoryCount: territories.length,
      diceCount: territories.reduce((total, territory) => total + territory.dice, 0),
      score: winnerId === null
        ? territories.length / totalTerritories
        : winnerId === player.id ? 1 : 0,
    };
  });
}

export function runCpuGame({
  seed,
  playerCount = 2,
  rules = {},
  profiles = [],
  maxTurns = 500,
  maxActions = 10000,
  recordActions = true,
} = {}) {
  if (!Number.isSafeInteger(seed)) throw new TypeError("seed must be a safe integer");
  if (!Number.isSafeInteger(playerCount) || !GAME_CONFIG.playerSetupMap[playerCount]) {
    throw new RangeError("playerCount must be at least 2");
  }
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) {
    throw new RangeError("maxTurns must be a positive safe integer");
  }
  if (!Number.isSafeInteger(maxActions) || maxActions < 1) {
    throw new RangeError("maxActions must be a positive safe integer");
  }

  const selectedProfiles = Array.from({ length: playerCount }, (_, id) => {
    const profile = profiles[id] || STANDARD_CPU_PROFILE;
    validateProfile(profile);
    return profile;
  });
  const game = new GameController({
    resolveBattlesImmediately: true,
    random: createSeededRandom(seed),
  });
  game.startGame(
    playerCount,
    { ...rules },
    selectedProfiles.map((_, id) => `CPU ${id + 1}`),
    selectedProfiles.map((profile) => ({ isAI: true, cpuProfile: profile.name })),
  );

  let turnCount = 0;
  let actionCount = 0;
  let pendingAttackRecord = null;
  const actions = [];
  game.onBattleEnd = (attackerRoll, defenderRoll, outcome) => {
    if (pendingAttackRecord) {
      pendingAttackRecord.outcome = outcome;
      pendingAttackRecord.attackerRoll = attackerRoll;
      pendingAttackRecord.defenderRoll = defenderRoll;
      pendingAttackRecord = null;
    }
  };

  while (game.phase === "playing" && turnCount < maxTurns && actionCount < maxActions) {
    const playerId = game.currentPlayerIndex;
    const action = chooseStandardCpuAction(game, playerId, selectedProfiles[playerId]);
    actionCount++;

    if (action.type === "attack") {
      const record = recordActions
        ? { turn: turnCount, playerId, state: captureBoard(game), action: { ...action } }
        : null;
      if (record) actions.push(record);
      pendingAttackRecord = record;
      game.initiateBattle(
        game.territories[action.sourceTerritoryId],
        game.territories[action.targetTerritoryId],
      );
    } else {
      if (recordActions) {
        actions.push({
          turn: turnCount,
          playerId,
          state: captureBoard(game),
          action: { ...action },
        });
      }
      game.endTurn();
      turnCount++;
    }
  }

  const status = game.phase === "gameover"
    ? "complete"
    : turnCount >= maxTurns ? "turn-limit" : "action-limit";
  const winnerId = game.winner?.id ?? null;

  return {
    seed,
    playerCount,
    rules: { ...rules },
    map: captureMap(game),
    profiles: selectedProfiles.map((profile) => ({
      name: profile.name,
      weights: { ...profile.weights },
    })),
    status,
    winnerId,
    turnCount,
    actionCount,
    players: getPlayerResults(game, winnerId),
    actions,
  };
}

export function runCpuTournament({
  profiles = [STANDARD_CPU_PROFILE],
  gamesPerProfile = 10,
  playerCount = 2,
  seed = 1,
  rules = {},
  maxTurns = 500,
  maxActions = 10000,
  recordActions = false,
  includeGames = false,
  onGameComplete,
} = {}) {
  if (!Number.isSafeInteger(gamesPerProfile) || gamesPerProfile < 1) {
    throw new RangeError("gamesPerProfile must be a positive safe integer");
  }
  if (!Number.isSafeInteger(seed)) throw new TypeError("seed must be a safe integer");
  if (!Array.isArray(profiles) || profiles.length === 0) {
    throw new TypeError("profiles must contain at least one CPU profile");
  }

  const summaries = profiles.map((profile) => ({
    profile: profile.name,
    games: gamesPerProfile,
    wins: 0,
    completed: 0,
    limited: 0,
    points: 0,
    totalTurns: 0,
  }));
  const games = [];
  let completedGames = 0;
  const totalGames = profiles.length * gamesPerProfile;

  profiles.forEach((profile, profileIndex) => {
    validateProfile(profile);
    for (let gameIndex = 0; gameIndex < gamesPerProfile; gameIndex++) {
      const candidateSeat = gameIndex % playerCount;
      const gameProfiles = Array.from({ length: playerCount }, (_, seat) =>
        seat === candidateSeat ? profile : STANDARD_CPU_PROFILE,
      );
      const result = runCpuGame({
        seed: seed + gameIndex,
        playerCount,
        rules,
        profiles: gameProfiles,
        maxTurns,
        maxActions,
        recordActions,
      });
      const summary = summaries[profileIndex];
      const candidateResult = result.players[candidateSeat];
      if (result.winnerId === candidateSeat) summary.wins++;
      if (result.status === "complete") summary.completed++;
      else summary.limited++;
      summary.points += candidateResult.score;
      summary.totalTurns += result.turnCount;
      if (includeGames) games.push(result);
      completedGames++;
      onGameComplete?.(result, {
        completedGames,
        totalGames,
        profile: profile.name,
        profileIndex,
        gameNumber: gameIndex + 1,
        gamesPerProfile,
        candidateSeat,
      });
    }
  });

  for (const summary of summaries) {
    summary.winRate = summary.wins / summary.games;
    summary.averageScore = summary.points / summary.games;
    summary.averageTurns = summary.totalTurns / summary.games;
    delete summary.points;
    delete summary.totalTurns;
  }

  return { seed, playerCount, summaries, games };
}
