import { GAME_CONFIG } from "../config/index.js";
import { STANDARD_CPU_PROFILE } from "./StandardCpu.js";
import { createSeededRandom } from "./CpuRandom.js";
import { runCpuTournament } from "./CpuMatchRunner.js";

export { createSeededRandom };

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
  if (!Number.isSafeInteger(eliteCount) || eliteCount < 1 || eliteCount >= populationSize) {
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
  if (!Number.isSafeInteger(seed)) throw new TypeError("seed must be a safe integer");

  const random = createSeededRandom(seed + 1);
  let population = [
    { name: "standard", weights: { ...STANDARD_CPU_PROFILE.weights } },
    ...createCpuProfileCandidates({ count: populationSize - 1, seed: seed + 2, variation }),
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
