import { GAME_CONFIG } from "../config/index.js";
import { GameController } from "../core/GameController.js";
import {
  chooseStandardCpuAction,
  STANDARD_CPU_PROFILE,
} from "./StandardCpu.js";

const RANDOM_MODULUS = 2147483647;

export function createSeededRandom(seed) {
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError("seed must be a safe integer");
  }

  let state = ((seed % (RANDOM_MODULUS - 1)) + RANDOM_MODULUS - 1) %
    (RANDOM_MODULUS - 1) + 1;
  return () => {
    state = (state * 16807) % RANDOM_MODULUS;
    return (state - 1) / (RANDOM_MODULUS - 1);
  };
}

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
    territories: game.territories.map(({ id, owner, dice }) => ({
      id,
      owner,
      dice,
    })),
  };
}

function captureMap(game) {
  return game.territories.map((territory) => ({
    id: territory.id,
    neighbors: game.territories
      .filter(
        (candidate) =>
          candidate.id !== territory.id && game.areAdjacent(territory, candidate),
      )
      .map((candidate) => candidate.id),
  }));
}

function getPlayerResults(game, winnerId) {
  const territoriesByPlayer = game.players.map((player) =>
    game.getOwnedTerritories(player.id),
  );
  const totalTerritories = game.territories.length;

  return game.players.map((player, id) => {
    const territories = territoriesByPlayer[id];
    return {
      playerId: player.id,
      profile: player.cpuProfile,
      territoryCount: territories.length,
      diceCount: territories.reduce((total, territory) => total + territory.dice, 0),
      score:
        winnerId === null
          ? territories.length / totalTerritories
          : winnerId === player.id
            ? 1
            : 0,
    };
  });
}

/**
 * Runs one CPU-only game. Action records contain the observed board and chosen
 * action so that self-play can later be used as training or evaluation data.
 */
export function runCpuGame({
  seed,
  playerCount = 2,
  rules = {},
  profiles = [],
  maxTurns = 500,
  maxActions = 10000,
  recordActions = true,
} = {}) {
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError("seed must be a safe integer");
  }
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
    selectedProfiles.map((profile) => ({
      isAI: true,
      cpuProfile: profile.name,
    })),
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

  while (
    game.phase === "playing" &&
    turnCount < maxTurns &&
    actionCount < maxActions
  ) {
    const playerId = game.currentPlayerIndex;
    const action = chooseStandardCpuAction(
      game,
      playerId,
      selectedProfiles[playerId],
    );
    actionCount++;

    if (action.type === "attack") {
      const record = recordActions
        ? {
            turn: turnCount,
            playerId,
            state: captureBoard(game),
            action: { ...action },
          }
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

  const status =
    game.phase === "gameover"
      ? "complete"
      : turnCount >= maxTurns
        ? "turn-limit"
        : "action-limit";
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

/**
 * Compares each candidate against standard CPU opponents, rotating the
 * candidate's seat so that results are not tied to a single turn order.
 */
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
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError("seed must be a safe integer");
  }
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

export function createCpuProfileCandidates({ count = 8, seed = 1, variation = 0.2 } = {}) {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RangeError("count must be a non-negative safe integer");
  }
  if (!Number.isFinite(variation) || variation < 0 || variation > 1) {
    throw new RangeError("variation must be between 0 and 1");
  }

  const random = createSeededRandom(seed);
  return Array.from({ length: count }, (_, candidateIndex) => ({
    name: `candidate-${candidateIndex + 1}`,
    weights: Object.fromEntries(
      Object.entries(STANDARD_CPU_PROFILE.weights).map(([key, weight]) => [
        key,
        weight * (1 + (random() * 2 - 1) * variation),
      ]),
    ),
  }));
}

function compareSummary(first, second) {
  return (
    second.averageScore - first.averageScore ||
    second.winRate - first.winRate ||
    second.completed / second.games - first.completed / first.games
  );
}

function mutateCpuProfile(profile, name, random, variation) {
  return {
    name,
    weights: Object.fromEntries(
      Object.entries(profile.weights).map(([key, weight]) => {
        const baseline = STANDARD_CPU_PROFILE.weights[key];
        const change = (random() * 2 - 1) * variation;
        return [
          key,
          Math.max(0, weight * (1 + change) + baseline * change * 0.25),
        ];
      }),
    ),
  };
}

/**
 * Evolves CPU evaluation weights by repeatedly selecting the best profiles
 * against the standard CPU and mutating their weights.
 */
export function runCpuEvolution({
  generations = 5,
  populationSize = 8,
  eliteCount = Math.max(1, Math.floor(populationSize / 2)),
  gamesPerProfile = 10,
  playerCount = 2,
  seed = 1,
  rules = {},
  maxTurns = 500,
  maxActions = 10000,
  variation = 0.2,
  validationGames = gamesPerProfile,
  onGameComplete,
} = {}) {
  if (!Number.isSafeInteger(generations) || generations < 1) {
    throw new RangeError("generations must be a positive safe integer");
  }
  if (!Number.isSafeInteger(populationSize) || populationSize < 3) {
    throw new RangeError("populationSize must be at least 3");
  }
  if (
    !Number.isSafeInteger(eliteCount) ||
    eliteCount < 1 ||
    eliteCount >= populationSize
  ) {
    throw new RangeError("eliteCount must be between 1 and populationSize - 1");
  }
  if (!Number.isSafeInteger(validationGames) || validationGames < 1) {
    throw new RangeError("validationGames must be a positive safe integer");
  }
  if (!Number.isFinite(variation) || variation <= 0 || variation > 1) {
    throw new RangeError("variation must be greater than 0 and at most 1");
  }
  if (!Number.isSafeInteger(playerCount) || !GAME_CONFIG.playerSetupMap[playerCount]) {
    throw new RangeError("playerCount must be at least 2");
  }
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError("seed must be a safe integer");
  }

  const random = createSeededRandom(seed + 1);
  let population = [
    { name: "standard", weights: { ...STANDARD_CPU_PROFILE.weights } },
    ...createCpuProfileCandidates({
      count: populationSize - 1,
      seed: seed + 2,
      variation,
    }),
  ];
  let bestProfile = null;
  let bestSummary = null;
  const history = [];

  for (let generation = 0; generation < generations; generation++) {
    population = population.map((profile, index) => ({
      ...profile,
      name: `generation-${generation + 1}-candidate-${index + 1}`,
    }));
    const tournament = runCpuTournament({
      profiles: population,
      gamesPerProfile,
      playerCount,
      seed: seed + generation * gamesPerProfile,
      rules,
      maxTurns,
      maxActions,
      onGameComplete: (result, progress) =>
        onGameComplete?.(result, {
          ...progress,
          stage: "training",
          generation: generation + 1,
        }),
    });
    const ranked = tournament.summaries
      .map((summary, index) => ({ profile: population[index], summary }))
      .sort((first, second) => compareSummary(first.summary, second.summary));
    const champion = ranked[0];
    if (!bestSummary || compareSummary(champion.summary, bestSummary) < 0) {
      bestProfile = {
        name: champion.profile.name,
        weights: { ...champion.profile.weights },
      };
      bestSummary = { ...champion.summary, generation: generation + 1 };
    }

    history.push({
      generation: generation + 1,
      best: { ...champion.summary },
      bestWeights: { ...champion.profile.weights },
    });
    if (generation === generations - 1) break;

    const nextPopulation = [
      { name: "standard", weights: { ...STANDARD_CPU_PROFILE.weights } },
      { name: "hall-of-fame", weights: { ...bestProfile.weights } },
      ...ranked
        .slice(0, Math.min(eliteCount, populationSize - 3))
        .map(({ profile }, index) => ({
          name: `elite-${index + 1}`,
          weights: { ...profile.weights },
        })),
    ];
    while (nextPopulation.length > populationSize) nextPopulation.pop();
    while (nextPopulation.length < populationSize) {
      const parent = ranked[Math.floor(random() * Math.min(eliteCount, ranked.length))];
      nextPopulation.push(
        mutateCpuProfile(
          parent.profile,
          `offspring-${nextPopulation.length + 1}`,
          random,
          variation,
        ),
      );
    }
    population = nextPopulation;
  }

  const validation = runCpuTournament({
    profiles: [bestProfile],
    gamesPerProfile: validationGames,
    playerCount,
    seed: seed + generations * gamesPerProfile,
    rules,
    maxTurns,
    maxActions,
    onGameComplete: (result, progress) =>
      onGameComplete?.(result, {
        ...progress,
        stage: "validation",
        generation: generations,
      }),
  }).summaries[0];

  return {
    seed,
    playerCount,
    bestProfile,
    bestTrainingResult: bestSummary,
    validation,
    history,
  };
}
