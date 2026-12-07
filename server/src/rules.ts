import { HttpError } from "./http.js";
import { MapGenerator } from "../../src/core/MapGenerator.js";
import { GAME_CONFIG } from "../../src/config/index.js";

export const RULE_KEYS = [
  "greatPower",
  "latterBonusDice",
  "latterBonusDice2",
  "cpuBalancedInitialBonus",
  "smallCountryBonus",
  "eightDiceAdjacentLimit",
  "eightDiceCountLimit",
];

export function validatePlayerCapacity(playerCount: number): void {
  try {
    MapGenerator.getDimensions(
      playerCount * GAME_CONFIG.initialTerritoriesPerPlayer,
    );
  } catch (error) {
    if (error instanceof RangeError) {
      throw new HttpError("マップ容量を超える参加人数です。", 409);
    }
    throw error;
  }
}

export function normalizeRules(value: unknown): Record<string, boolean | number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError("ルール設定が正しくありません。", 400);
  }
  const input = value as Record<string, unknown>;
  const rules: Record<string, boolean | number> = {};
  for (const key of RULE_KEYS) {
    if (input[key] !== undefined && typeof input[key] !== "boolean") {
      throw new HttpError("ルール設定が正しくありません。", 400);
    }
    rules[key] = input[key] === true;
  }
  for (const [key, min, max] of [
    ["greatPowerThreshold", 1, 36],
    ["smallCountryThreshold", 1, 36],
    ["eightDiceCountLimitValue", 1, 36],
  ] as const) {
    if (input[key] !== undefined) {
      const number = Number(input[key]);
      if (!Number.isInteger(number) || number < min || number > max) {
        throw new HttpError("ルール設定が正しくありません。", 400);
      }
      rules[key] = number;
    }
  }
  return rules;
}
