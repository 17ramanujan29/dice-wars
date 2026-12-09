import { describe, expect, it } from "vitest";
import { CPU_PROFILE_WEIGHTS } from "./cpu-profile.js";
import {
  chooseStandardCpuAction,
  getBattleOutcomeProbabilities,
  getExpectedReinforcementDistribution,
  getPlayerBoardFeatures,
  getStandardCpuPlayerPowers,
  getStandardCpuTurnAwarePowers,
  STANDARD_CPU_PROFILE,
} from "./StandardCpu.js";

describe("standard CPU profile configuration", () => {
  it("uses the weights from the generated profile module", () => {
    expect(STANDARD_CPU_PROFILE.weights).toBe(CPU_PROFILE_WEIGHTS);
  });
});

describe("standard CPU probability calculations", () => {
  it("calculates exact one-die battle outcome probabilities", () => {
    const outcome = getBattleOutcomeProbabilities(1, 1);

    expect(outcome.win).toBeCloseTo(15 / 36);
    expect(outcome.draw).toBeCloseTo(6 / 36);
    expect(outcome.loss).toBeCloseTo(15 / 36);
    expect(outcome.win + outcome.draw + outcome.loss).toBeCloseTo(1);
  });

  it("calculates the expected reinforcement distribution without sampling", () => {
    const game = {
      territories: [
        { id: 0, owner: 0, dice: 1 },
        { id: 1, owner: 0, dice: 1 },
      ],
      getReinforcementCount: () => 1,
      getReinforcementMaxDice: () => 8,
    };

    const [distribution] = getExpectedReinforcementDistribution(game, 0).values();

    expect(distribution[1]).toBeCloseTo(0.5);
    expect(distribution[2]).toBeCloseTo(0.5);
    expect(distribution.reduce((sum, probability) => sum + probability, 0)).toBeCloseTo(1);
  });
});

describe("standard CPU player power evaluation", () => {
  it("reports connectivity, boundary, bottleneck, and attack-route features", () => {
    const links = new Set([
      "0-1", "1-0", "1-2", "2-1", "2-3", "3-2", "3-4", "4-3",
    ]);
    const game = {
      players: [{ id: 0 }, { id: 1 }],
      territories: [
        { id: 0, owner: 0, dice: 3 },
        { id: 1, owner: 0, dice: 3 },
        { id: 2, owner: 0, dice: 3 },
        { id: 3, owner: 1, dice: 2 },
        { id: 4, owner: 1, dice: 2 },
      ],
      areAdjacent: (first, second) =>
        links.has(`${first.id}-${second.id}`),
    };

    const features = getPlayerBoardFeatures(game, 0);

    expect(features.maxConnected).toBe(3);
    expect(features.componentCount).toBe(1);
    expect(features.boundaryEdges).toBe(1);
    expect(features.bottleneckTerritories).toBe(1);
    expect(features.attackRouteValue).toBeGreaterThan(0);
  });

  it("evaluates a player's dice as part of their board power", () => {
    const game = {
      players: [{ id: 0 }, { id: 1 }],
      territories: [
        { id: 0, owner: 0, dice: 2 },
        { id: 1, owner: 1, dice: 3 },
      ],
      areAdjacent: () => false,
      getReinforcementCount: () => 0,
      getReinforcementMaxDice: () => 8,
    };

    const [firstPower, secondPower] = getStandardCpuPlayerPowers(game);

    expect(secondPower).toBeGreaterThan(firstPower);
  });

  it("includes the current turn's expected CPU action value in the score", () => {
    const game = {
      players: [{ id: 0 }, { id: 1 }],
      territories: [
        { id: 0, owner: 0, dice: 8 },
        { id: 1, owner: 1, dice: 1 },
      ],
      currentPlayerIndex: 0,
      phase: "playing",
      rules: {},
      areAdjacent: (first, second) => first.id !== second.id,
      getOwnedTerritories(playerId) {
        return this.territories.filter((territory) => territory.owner === playerId);
      },
      getMaxConnected(playerId) {
        return this.getOwnedTerritories(playerId).length;
      },
      getReinforcementCount: () => 0,
      getReinforcementMaxDice: () => 8,
      enforceEightDiceAdjacentLimit: () => {},
      distributeReinforcements: () => {},
    };

    const staticPowers = getStandardCpuPlayerPowers(game);
    const turnAwarePowers = getStandardCpuTurnAwarePowers(game, 0);

    expect(turnAwarePowers[0]).toBeGreaterThan(staticPowers[0]);
    expect(turnAwarePowers[1]).toBeLessThan(staticPowers[1]);
  });

  it("re-evaluates later actions after earlier attacks change the board", () => {
    const game = {
      players: [{ id: 0 }, { id: 1 }],
      territories: [
        { id: 0, owner: 0, dice: 6 },
        { id: 1, owner: 1, dice: 5 },
      ],
      currentPlayerIndex: 0,
      phase: "playing",
      rules: {},
      areAdjacent: (first, second) => first.id !== second.id,
      getOwnedTerritories(playerId) {
        return this.territories.filter((territory) => territory.owner === playerId);
      },
      getMaxConnected(playerId) {
        return this.getOwnedTerritories(playerId).length;
      },
      getReinforcementCount: () => 0,
      getReinforcementMaxDice: () => 8,
      enforceEightDiceAdjacentLimit: () => {},
      distributeReinforcements: () => {},
    };

    const firstStarts = getStandardCpuTurnAwarePowers(game, 0);
    const secondStarts = getStandardCpuTurnAwarePowers(game, 1);

    expect(firstStarts).not.toEqual(secondStarts);
  });

  it("follows game.turnOrder instead of sequential player IDs in turn-aware evaluation", () => {
    const createThreePlayerGame = (turnOrder) => ({
      players: [{ id: 0 }, { id: 1 }, { id: 2 }],
      turnOrder,
      territories: [
        { id: 0, owner: 0, dice: 2 },
        { id: 1, owner: 1, dice: 6 },
        { id: 2, owner: 2, dice: 5 },
      ],
      currentPlayerIndex: 0,
      phase: "playing",
      rules: {},
      areAdjacent: (first, second) =>
        (first.id === 1 && second.id === 2) ||
        (first.id === 2 && second.id === 1),
      getOwnedTerritories(playerId) {
        return this.territories.filter((territory) => territory.owner === playerId);
      },
      getMaxConnected(playerId) {
        return this.getOwnedTerritories(playerId).length;
      },
      getReinforcementCount: () => 0,
      getReinforcementMaxDice: () => 8,
      enforceEightDiceAdjacentLimit: () => {},
      distributeReinforcements: () => {},
    });

    const sequentialOrder = getStandardCpuTurnAwarePowers(
      createThreePlayerGame([0, 1, 2]),
      0,
    );
    const reversedFollowUpOrder = getStandardCpuTurnAwarePowers(
      createThreePlayerGame([0, 2, 1]),
      0,
    );

    expect(sequentialOrder).not.toEqual(reversedFollowUpOrder);
  });
});

describe("standard CPU action selection", () => {
  it("chooses an overwhelmingly favorable adjacent attack", () => {
    const territories = [
      { id: 0, owner: 0, dice: 8 },
      { id: 1, owner: 1, dice: 1 },
    ];
    const game = {
      players: [{ id: 0 }, { id: 1 }],
      territories,
      currentPlayerIndex: 0,
      phase: "playing",
      rules: {},
      areAdjacent: (first, second) => first.id !== second.id,
      getOwnedTerritories(playerId) {
        return this.territories.filter((territory) => territory.owner === playerId);
      },
      getMaxConnected(playerId) {
        return this.getOwnedTerritories(playerId).length;
      },
      getReinforcementCount: () => 0,
      getReinforcementMaxDice: () => 8,
      enforceEightDiceAdjacentLimit: () => {},
    };

    expect(chooseStandardCpuAction(game, 0)).toMatchObject({
      type: "attack",
      sourceTerritoryId: 0,
      targetTerritoryId: 1,
    });
  });
});
