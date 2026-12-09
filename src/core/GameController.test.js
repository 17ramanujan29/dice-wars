import { describe, expect, it } from 'vitest';
import { GameController } from './GameController.js';
import { MapGenerator } from './MapGenerator.js';
import { GAME_CONFIG } from '../config/index.js';
import { getValidNeighbors } from '../utils/hexUtils.js';
import {
  getStandardCpuPlayerPowers,
  getStandardCpuTurnAwarePowers,
} from '../ai/StandardCpu.js';

function createSeededRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

describe('GameController initial dice assignment', () => {
  it('limits the maximum player count to the map cell capacity', () => {
    expect(MapGenerator.getMaxPlayerCount()).toBe(56);
    expect(MapGenerator.getDimensions(
      56 * GAME_CONFIG.initialTerritoriesPerPlayer,
    )).toEqual({ width: 150, height: 113 });
    expect(() =>
      MapGenerator.getDimensions(
        57 * GAME_CONFIG.initialTerritoriesPerPlayer,
      ),
    ).toThrow(RangeError);
  });

  it('scales setup and latter-player bonuses for games with more than four players', () => {
    expect(GAME_CONFIG.playerSetupMap[5]).toEqual({ terr: 45, dice: 30 });
    expect(GAME_CONFIG.playerSetupMap[6]).toEqual({ terr: 54, dice: 30 });
    expect(GAME_CONFIG.bonusMap[2]).toEqual([0, 4]);
    expect(GAME_CONFIG.bonusMap[3]).toEqual([0, 3, 6]);
    expect(GAME_CONFIG.bonusMap[4]).toEqual([0, 2, 4, 6]);
    expect(GAME_CONFIG.bonusMap[5]).toEqual([0, 1, 2, 3, 4]);
    expect(GAME_CONFIG.bonusMap[6]).toEqual([0, 1, 2, 3, 4, 5]);

    const game = new GameController({ random: createSeededRandom(5) });
    game.startGame(5, { latterBonusDice: true });

    expect(game.territories).toHaveLength(45);
    expect(game.gridWidth).toBeGreaterThan(GAME_CONFIG.gridWidth);
    expect(game.gridHeight).toBeGreaterThan(GAME_CONFIG.gridHeight);
    expect(
      game.players.map((player) => game.getOwnedTerritories(player.id).length),
    ).toEqual([9, 9, 9, 9, 9]);
    expect(game.players.every((player) => /^#[0-9a-f]{6}$/i.test(player.color)))
      .toBe(true);
    expect(
      game.territories.reduce((total, territory) => total + territory.dice, 0),
    ).toBe(160);

    const restoredGame = new GameController();
    restoredGame.applySnapshot(game.createSnapshot());
    expect(restoredGame.gridWidth).toBe(game.gridWidth);
    expect(restoredGame.gridHeight).toBe(game.gridHeight);

    const sevenPlayerGame = new GameController({ random: createSeededRandom(7) });
    sevenPlayerGame.startGame(7, {});
    expect(sevenPlayerGame.players).toHaveLength(7);
    expect(new Set(sevenPlayerGame.players.map((player) => player.color)).size)
      .toBe(7);
  });

  it('keeps each territory between 2 and 5 even after latter bonuses are applied', () => {
    const game = new GameController();

    game.startGame(2, {
      greatPower: false,
      latterBonusDice: true,
      latterBonusDice2: true,
      smallCountryBonus: false,
      eightDiceAdjacentLimit: false,
      eightDiceCountLimit: false,
    });

    const diceValues = game.territories.map((territory) => territory.dice);

    expect(diceValues.every((dice) => dice >= 2 && dice <= 5)).toBe(true);
  });

  it('starts a game with CPU-balanced initial bonuses enabled', () => {
    const game = new GameController();

    game.startGame(2, {
      cpuBalancedInitialBonus: true,
      latterBonusDice: true,
      latterBonusDice2: true,
    });

    expect(game.territories).toHaveLength(18);
    expect(
      game.territories.every(
        (territory) => territory.dice >= 2 && territory.dice <= 5,
      ),
    ).toBe(true);
  });

  it('uses CPU evaluation to reduce initial player power variance', () => {
    const game = new GameController();
    game.players = [{ id: 0 }, { id: 1 }];
    game.rules = { cpuBalancedInitialBonus: true };
    game.territories = [
      { id: 0, owner: 0, dice: 2 },
      { id: 1, owner: 0, dice: 2 },
      { id: 2, owner: 1, dice: 3 },
      { id: 3, owner: 1, dice: 3 },
    ];
    game.areAdjacent = () => false;

    const before = getStandardCpuTurnAwarePowers(game);
    const beforeDifference = Math.abs(before[0] - before[1]);

    game.applyCpuBalancedInitialBonus();

    const after = getStandardCpuTurnAwarePowers(game);
    const afterDifference = Math.abs(after[0] - after[1]);

    expect(afterDifference).toBeLessThan(beforeDifference);
    expect(game.territories.every((territory) => territory.dice <= 5)).toBe(true);
    expect(game.territories.slice(0, 2).some((territory) => territory.dice > 2)).toBe(true);
  });

  it('does not also apply fixed latter-player bonuses when CPU balancing is enabled', () => {
    const game = new GameController();
    game.players = [{ id: 0 }, { id: 1 }];
    game.rules = {
      cpuBalancedInitialBonus: true,
      latterBonusDice: true,
      latterBonusDice2: true,
    };
    game.territories = Array.from({ length: 18 }, (_, id) => ({
      id,
      owner: id < 9 ? 0 : 1,
      dice: 0,
    }));
    game.areAdjacent = () => false;
    game.distributeTerritoriesAndDice(30);

    const totalDice = game.territories.reduce(
      (total, territory) => total + territory.dice,
      0,
    );
    expect(totalDice).toBe(60);
    expect(game.territories.every((territory) => territory.dice >= 2)).toBe(true);
    expect(game.territories.every((territory) => territory.dice <= 5)).toBe(true);
  });

  it('reproduces the initial map and dice when given the same random seed', () => {
    const first = new GameController({ random: createSeededRandom(42) });
    const second = new GameController({ random: createSeededRandom(42) });
    const rules = { cpuBalancedInitialBonus: true };

    first.startGame(2, rules);
    second.startGame(2, rules);

    const snapshot = (game) =>
      game.territories.map((territory) => ({
        owner: territory.owner,
        dice: territory.dice,
        hexes: territory.hexes,
      }));
    expect(snapshot(first)).toEqual(snapshot(second));
  });

  it('balances initial territory ownership without changing player territory counts', () => {
    const game = new GameController({ random: createSeededRandom(17) });
    game.players = [{ id: 0 }, { id: 1 }];
    game.currentPlayerIndex = 0;
    game.rules = {};
    game.territories = Array.from({ length: 8 }, (_, id) => ({
      id,
      owner: id % 2,
      dice: 2,
    }));
    const adjacentPairs = new Set([
      "0-1", "1-0", "1-2", "2-1", "2-3", "3-2",
      "3-4", "4-3", "4-5", "5-4", "5-6", "6-5", "6-7", "7-6",
    ]);
    game.areAdjacent = (first, second) =>
      adjacentPairs.has(`${first.id}-${second.id}`);

    game.optimizeInitialTerritoryOwnership();

    expect(game.getOwnedTerritories(0)).toHaveLength(4);
    expect(game.getOwnedTerritories(1)).toHaveLength(4);
    expect(game.territories.every((territory) => territory.dice === 2)).toBe(true);
  });

  it('balances 3-player turn-aware powers using the configured turnOrder', () => {
    const game = new GameController({ random: createSeededRandom(3) });
    game.startGame(
      3,
      { cpuBalancedInitialBonus: true },
      ['P1', 'P2', 'P3'],
      [],
      [1, 2, 0],
    );

    const turnAwarePowers = getStandardCpuTurnAwarePowers(
      game,
      game.currentPlayerIndex,
    );
    const spread = Math.max(...turnAwarePowers) - Math.min(...turnAwarePowers);
    expect(spread).toBeLessThan(2.5);
  });
});

describe('GameController turn order', () => {
  it('uses and advances through a provided turn order', () => {
    const game = new GameController({ resolveBattlesImmediately: true });
    game.startGame(3, {}, ['A', 'B', 'C'], [], [2, 0, 1]);

    expect(game.currentPlayerIndex).toBe(2);

    game.endTurn();
    expect(game.currentPlayerIndex).toBe(0);

    game.endTurn();
    expect(game.currentPlayerIndex).toBe(1);
  });
});

describe('GameController immediate battle resolution', () => {
  it('resolves battles synchronously when configured for an authoritative server', () => {
    const game = new GameController({ resolveBattlesImmediately: true });
    const rules = {
      greatPower: false,
      latterBonusDice: false,
      latterBonusDice2: false,
      smallCountryBonus: false,
      eightDiceAdjacentLimit: false,
      eightDiceCountLimit: false,
    };
    game.startGame(2, rules);

    const source = game.territories.find((first) =>
      game.territories.some(
        (second) => first.id !== second.id && game.areAdjacent(first, second),
      ),
    );
    const target = game.territories.find(
      (territory) =>
        territory.id !== source.id && game.areAdjacent(source, territory),
    );
    source.owner = game.currentPlayerIndex;
    source.dice = 8;
    target.owner = 1;
    target.dice = 1;
    const battleEvents = [];
    game.onBattleStart = (...event) => battleEvents.push(event);
    game.onBattleEnd = (...event) => battleEvents.push(event);

    game.handleTerritoryClick(source.id);
    game.handleTerritoryClick(target.id);

    expect(battleEvents).toHaveLength(2);
    expect(["playing", "gameover"]).toContain(game.phase);
  });

  it('builds adjacency cache entries from the generated hex grid', () => {
    const game = new GameController({ resolveBattlesImmediately: true });
    game.startGame(2, {});

    for (const first of game.territories) {
      for (const second of game.territories) {
        const expected = first.hexes.some((hex) =>
          getValidNeighbors(hex.c, hex.r).some(
            (neighbor) =>
              game.hexGrid[neighbor.col][neighbor.row].territoryId === second.id,
          ),
        );
        expect(game.areAdjacent(first, second)).toBe(expected);
      }
    }
  });
});
