import { GAME_CONFIG } from '../config/index.js';
import { HEX_DIRS, getHexCenter } from '../utils/hexUtils.js';
import { Territory } from '../models/Territory.js';

/**
 * マップ生成ユーティリティクラス
 * すべてのメソッドが静的であり、インスタンス化せずに利用可能
 */
export class MapGenerator {
    static getMaxPlayerCount() {
        let playerCount = 1;
        const maxPlayerCount = Math.floor(
            GAME_CONFIG.maxMapCells /
            (
                GAME_CONFIG.targetHexesPerTerritory *
                GAME_CONFIG.initialTerritoriesPerPlayer
            ),
        );

        for (let candidate = 2; candidate <= maxPlayerCount; candidate++) {
            try {
                MapGenerator.getDimensions(
                    candidate * GAME_CONFIG.initialTerritoriesPerPlayer,
                );
                playerCount = candidate;
            } catch (error) {
                if (!(error instanceof RangeError)) throw error;
                break;
            }
        }
        return playerCount;
    }

    static getDimensions(numTerritories) {
        if (!Number.isSafeInteger(numTerritories) || numTerritories < 1) {
            throw new RangeError('numTerritories must be a positive safe integer');
        }

        const baseTerritories = 36;
        const scale = Math.max(1, Math.sqrt(numTerritories / baseTerritories));
        const width = Math.ceil(GAME_CONFIG.gridWidth * scale);
        const height = Math.ceil(GAME_CONFIG.gridHeight * scale);
        if (width * height > GAME_CONFIG.maxMapCells) {
            throw new RangeError('現在のマップ容量を超える領土数です');
        }
        return { width, height };
    }

    /**
     * 指定された数の領土を含むマップを生成
     * @param {number} numTerritories - 生成する領土数
     * @returns {{ grid: Array, territories: Territory[] }}
     */
    static generate(numTerritories, random = Math.random, dimensions = MapGenerator.getDimensions(numTerritories)) {
        let hexGrid = [];
        let territories = [];
        let mapSuccess = false;

        for (
            let mapAttempt = 0;
            mapAttempt < GAME_CONFIG.mapGenerationMaxAttempts && !mapSuccess;
            mapAttempt++
        ) {
            hexGrid = MapGenerator.initGrid(dimensions.width, dimensions.height);
            territories = [];
            let mapFailed = false;

            for (let tId = 0; tId < numTerritories; tId++) {
                if (!MapGenerator.createSingleTerritory(
                    hexGrid,
                    territories,
                    tId,
                    numTerritories,
                    random,
                    dimensions.width,
                    dimensions.height,
                )) {
                    mapFailed = true; 
                    break;
                }
            }
            if (!mapFailed) mapSuccess = true;
        }
        if (!mapSuccess) {
            throw new Error(`${numTerritories}領土のマップを生成できませんでした`);
        }
        return { grid: hexGrid, territories };
    }

    /**
     * グリッドを初期化
     * @returns {Array} 初期化されたグリッド
     */
    static initGrid(width = GAME_CONFIG.gridWidth, height = GAME_CONFIG.gridHeight) {
        return Array.from({ length: width }, (_, c) =>
            Array.from({ length: height }, (_, r) => ({
                col: c,
                row: r,
                active: false,
                territoryId: null
            }))
        );
    }

    /**
     * 単一の領土を作成
     * @param {Array} hexGrid - グリッド
     * @param {Territory[]} territories - 領土配列
     * @param {number} tId - 領土ID
     * @param {number} numTerritories - 総領土数（デバッグ用）
     * @returns {boolean} 作成成功かどうか
     */
    static createSingleTerritory(
        hexGrid,
        territories,
        tId,
        numTerritories,
        random = Math.random,
        width = hexGrid.length,
        height = hexGrid[0].length,
    ) {
        for (let attempt = 0; attempt < GAME_CONFIG.mapGenerationMaxRetries; attempt++) {
            const seed = MapGenerator.findSeed(hexGrid, tId, random, width, height);
            if (!seed) return false;

            let tempHexes = [{ c: seed.col, r: seed.row }];
            MapGenerator.setHexActive(hexGrid, seed.col, seed.row, tId, true);

            let trapped = false;
            while (tempHexes.length < GAME_CONFIG.targetHexesPerTerritory) {
                const next = MapGenerator.findNextNeighbor(
                    hexGrid,
                    tempHexes,
                    random,
                    width,
                    height,
                );
                if (!next) { trapped = true; break; }
                MapGenerator.setHexActive(hexGrid, next.col, next.row, tId, true);
                tempHexes.push({ c: next.col, r: next.row });
            }

            if (!trapped && tempHexes.length === GAME_CONFIG.targetHexesPerTerritory) {
                const centerHex = MapGenerator.calculateCentroid(tempHexes);
                territories.push(new Territory(tId, tempHexes, centerHex));
                return true;
            } else {
                tempHexes.forEach(h => MapGenerator.setHexActive(hexGrid, h.c, h.r, null, false));
            }
        }
        return false;
    }

    /**
     * シード（領土の開始位置）を見つける
     * @param {Array} hexGrid - グリッド
     * @param {number} tId - 領土ID
     * @returns {{col: number, row: number} | null}
     */
    static findSeed(
        hexGrid,
        tId,
        random = Math.random,
        width = hexGrid.length,
        height = hexGrid[0].length,
    ) {
        if (tId === 0) {
            return { 
                col: Math.floor(width / 2),
                row: Math.floor(height / 2)
            };
        }
        const available = [];
        for (let c = 0; c < width; c++) {
            for (let r = 0; r < height; r++) {
                if (hexGrid[c][r].active) continue;
                const dirs = HEX_DIRS[c & 1];
                let touchesTerritory = false;
                for (const [dc, dr] of dirs) {
                    const nc = c + dc;
                    const nr = r + dr;
                    if (
                        nc >= 0 &&
                        nc < width &&
                        nr >= 0 &&
                        nr < height &&
                        hexGrid[nc][nr].active
                    ) {
                        touchesTerritory = true;
                        break;
                    }
                }
                if (touchesTerritory) {
                    available.push({ col: c, row: r });
                }
            }
        }
        return available.length ? available[Math.floor(random() * available.length)] : null;
    }

    /**
     * 領土の次の neighboring hex を見つける
     * @param {Array} hexGrid - グリッド
     * @param {Array} tempHexes - 現在の一時的な hexes
     * @returns {{col: number, row: number} | null}
     */
    static findNextNeighbor(
        hexGrid,
        tempHexes,
        random = Math.random,
        width = hexGrid.length,
        height = hexGrid[0].length,
    ) {
        const potential = [];
        const seen = new Set();
        for (let h of tempHexes) {
            for (const [dc, dr] of HEX_DIRS[h.c & 1]) {
                const col = h.c + dc;
                const row = h.r + dr;
                if (
                    col >= 0 &&
                    col < width &&
                    row >= 0 &&
                    row < height
                ) {
                    const key = col * height + row;
                    if (!hexGrid[col][row].active && !seen.has(key)) {
                        seen.add(key);
                        potential.push({ col, row });
                    }
                }
            }
        }
        return potential.length ? potential[Math.floor(random() * potential.length)] : null;
    }

    /**
     * hexes のセントロイド（中心）を計算
     * @param {Array} hexes - hex の配列
     * @returns {{c: number, r: number}}
     */
    static calculateCentroid(hexes) {
        let sumX = 0, sumY = 0;
        hexes.forEach(h => {
            const p = getHexCenter(h.c, h.r, GAME_CONFIG.targetHexesPerTerritory);
            sumX += p.x; 
            sumY += p.y;
        });
        const cX = sumX / hexes.length, cY = sumY / hexes.length;
        
        let bestHex = hexes[0], minDist = Infinity;
        hexes.forEach(h => {
            const p = getHexCenter(h.c, h.r, GAME_CONFIG.targetHexesPerTerritory);
            const dist = Math.hypot(p.x - cX, p.y - cY);
            if (dist < minDist) { 
                minDist = dist; 
                bestHex = h; 
            }
        });
        return { c: bestHex.c, r: bestHex.r };
    }

    /**
     * hex の active 状態と territoryId を設定
     * @param {Array} hexGrid - グリッド
     * @param {number} col - 列
     * @param {number} row - 行
     * @param {number | null} tId - 領土ID
     * @param {boolean} isActive - アクティブかどうか
     */
    static setHexActive(hexGrid, col, row, tId, isActive) {
        hexGrid[col][row].active = isActive;
        hexGrid[col][row].territoryId = tId;
    }
}