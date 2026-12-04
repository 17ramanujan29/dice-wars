import { describe, expect, it } from "vitest";
import {
  chooseStandardCpuAction,
  getBattleOutcomeProbabilities,
  getExpectedReinforcementDistribution,
} from "./StandardCpu.js";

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
