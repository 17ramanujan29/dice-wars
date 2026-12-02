import { describe, expect, it } from 'vitest';
import { GameController } from './GameController.js';
import { getValidNeighbors } from '../utils/hexUtils.js';

describe('GameController initial dice assignment', () => {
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

    const source = game.territories.find(
      (territory) =>
        territory.owner === game.currentPlayerIndex && territory.dice > 1,
    );
    const target = game.territories.find(
      (territory) =>
        territory.owner !== game.currentPlayerIndex &&
        game.areAdjacent(source, territory),
    );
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
