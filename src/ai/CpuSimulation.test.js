import { describe, expect, it } from "vitest";
import {
  createCpuProfileCandidates,
  createSeededRandom,
  runCpuEvolution,
  runCpuGame,
  runCpuTournament,
} from "./CpuSimulation.js";

describe("CPU self-play simulation", () => {
  it("creates reproducible random sequences", () => {
    const first = createSeededRandom(42);
    const second = createSeededRandom(42);

    expect(Array.from({ length: 5 }, first)).toEqual(
      Array.from({ length: 5 }, second),
    );
  });

  it("records reproducible CPU-only actions and stops at the action limit", () => {
    const options = {
      seed: 42,
      playerCount: 2,
      maxActions: 3,
      recordActions: true,
    };
    const first = runCpuGame(options);
    const second = runCpuGame(options);

    expect(first).toEqual(second);
    expect(first.status).toBe("action-limit");
    expect(first.actionCount).toBe(3);
    expect(first.actions).toHaveLength(3);
    expect(first.map).toHaveLength(18);
    expect(first.map[0]).toHaveProperty("neighbors");
    expect(first.profiles.map((profile) => profile.name)).toEqual([
      "standard",
      "standard",
    ]);
  });

  it("compares profiles while rotating the candidate player seat", () => {
    const completed = [];
    const result = runCpuTournament({
      gamesPerProfile: 2,
      playerCount: 2,
      seed: 10,
      maxActions: 1,
      onGameComplete: (game, progress) => completed.push({ game, progress }),
    });

    expect(result.summaries).toHaveLength(1);
    expect(result.summaries[0]).toMatchObject({
      profile: "standard",
      games: 2,
      wins: 0,
      completed: 0,
      limited: 2,
      averageTurns: 0,
    });
    expect(completed).toHaveLength(2);
    expect(completed.map(({ progress }) => progress.completedGames)).toEqual([
      1,
      2,
    ]);
    expect(completed.every(({ game }) => game.status === "action-limit")).toBe(
      true,
    );
  });

  it("rejects invalid simulation limits and profiles", () => {
    expect(() => runCpuGame({ seed: 1, playerCount: 1 })).toThrow(
      "playerCount must be between 2 and 4",
    );
    expect(() => runCpuGame({ seed: 1, maxActions: 0 })).toThrow(
      "maxActions must be a positive safe integer",
    );
    expect(() => runCpuGame({ seed: 1, profiles: [{ name: "broken", weights: {} }] }))
      .toThrow('CPU profile weight "die" must be a non-negative number');
  });

  it("creates reproducible candidate profiles for weight tuning", () => {
    const first = createCpuProfileCandidates({ count: 2, seed: 7 });
    const second = createCpuProfileCandidates({ count: 2, seed: 7 });

    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
    expect(first[0].name).toBe("candidate-1");
    expect(first[0].weights).not.toEqual(first[1].weights);
  });

  it("evolves profiles reproducibly and evaluates the winner on separate seeds", () => {
    const options = {
      generations: 2,
      populationSize: 3,
      eliteCount: 1,
      gamesPerProfile: 2,
      validationGames: 2,
      playerCount: 2,
      seed: 12,
      maxActions: 1,
    };
    const first = runCpuEvolution(options);
    const second = runCpuEvolution(options);

    expect(first).toEqual(second);
    expect(first.history).toHaveLength(2);
    expect(first.bestProfile.weights).toHaveProperty("die");
    expect(first.validation.games).toBe(2);
    expect(first.validation).toHaveProperty("averageScore");
  });

  it("rejects populations without room to evolve", () => {
    expect(() => runCpuEvolution({ populationSize: 1 })).toThrow(
      "populationSize must be at least 3",
    );
    expect(() => runCpuEvolution({ populationSize: 2 })).toThrow(
      "populationSize must be at least 3",
    );
  });
});
