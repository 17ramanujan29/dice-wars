import { GAME_CONFIG, RENDER_CONFIG, UI_CONFIG } from "../config/index.js";
import { Player } from "../models/Player.js";
import { Territory } from "../models/Territory.js";
import { MapGenerator } from "./MapGenerator.js";
import { getValidNeighbors } from "../utils/hexUtils.js";
import {
  getStandardCpuPlayerPowers,
  getStandardCpuTurnAwarePowers,
} from "../ai/StandardCpu.js";

const INITIAL_TERRITORY_SWAP_CANDIDATES = 48;
const MAX_INITIAL_TERRITORY_SWAP_PASSES = 2;

function getPlayerColor(playerIndex) {
  if (RENDER_CONFIG.colors[playerIndex]) {
    return RENDER_CONFIG.colors[playerIndex];
  }

  const hue = (playerIndex * 137.508) % 360;
  const chroma = 0.7;
  const secondary = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
  const match = 0.55 - chroma / 2;
  const rgb =
    hue < 60 ? [chroma, secondary, 0] :
      hue < 120 ? [secondary, chroma, 0] :
        hue < 180 ? [0, chroma, secondary] :
          hue < 240 ? [0, secondary, chroma] :
            hue < 300 ? [secondary, 0, chroma] : [chroma, 0, secondary];
  return `#${rgb
    .map((channel) =>
      Math.round((channel + match) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

export class GameController {
  constructor({ resolveBattlesImmediately = false, random = Math.random } = {}) {
    this.players = [];
    this.territories = [];
    this.hexGrid = [];
    this.gridWidth = GAME_CONFIG.gridWidth;
    this.gridHeight = GAME_CONFIG.gridHeight;
    this.currentPlayerIndex = 0;
    this.selectedTerritoryId = null;
    this.phase = "start"; // 'start', 'playing', 'battling', 'gameover'
    this.rules = {
      greatPower: false,
      latterBonusDice: false,
      latterBonusDice2: false,
      cpuBalancedInitialBonus: false,
      smallCountryBonus: false,
      eightDiceAdjacentLimit: false,
      eightDiceCountLimit: false,
    };
    this.onStateChange = null;
    this.onBattleStart = null;
    this.onBattleEnd = null;
    this.resolveBattlesImmediately = resolveBattlesImmediately;
    this.random = random;
  }

  startGame(numPlayers, rules, playerNames = [], playerTypes = []) {
    this.rules = rules;
    const setup = GAME_CONFIG.playerSetupMap[numPlayers];
    if (!setup) {
      throw new RangeError("numPlayers must be at least 2");
    }
    const dimensions = MapGenerator.getDimensions(setup.terr);
    this.gridWidth = dimensions.width;
    this.gridHeight = dimensions.height;

    this.players = Array.from(
      { length: numPlayers },
      (_, i) =>
      new Player(
        i,
        getPlayerColor(i),
          playerNames[i] || `Player ${i + 1}`,
          playerTypes[i]?.isAI || false,
          playerTypes[i]?.cpuProfile || "standard",
        ),
    );
    this.currentPlayerIndex = 0;
    this.selectedTerritoryId = null;

    // MapGeneratorの静的メソッドを使用
    const mapData = MapGenerator.generate(setup.terr, this.random, dimensions);
    this.hexGrid = mapData.grid;
    this.territories = mapData.territories;

    // 隣接キャッシュを初期化
    this._initAdjacencyCache();

    this.distributeTerritoriesAndDice(setup.dice);
    this.phase = "playing";
    this.notifyStateChange();
  }

  /**
   * 隣接キャッシュを初期化
   */
  _initAdjacencyCache() {
    const adjacencyCache = new Map();
    for (const territory of this.territories) {
      for (const hex of territory.hexes) {
        for (const neighbor of getValidNeighbors(
          hex.c,
          hex.r,
          this.gridWidth,
          this.gridHeight,
        )) {
          const neighborId = this.hexGrid[neighbor.col][neighbor.row]?.territoryId;
          if (neighborId === null || neighborId === territory.id) continue;
          adjacencyCache.set(`${territory.id}-${neighborId}`, true);
          adjacencyCache.set(`${neighborId}-${territory.id}`, true);
        }
      }
    }
    for (let first = 0; first < this.territories.length; first++) {
      for (let second = first + 1; second < this.territories.length; second++) {
        const firstId = this.territories[first].id;
        const secondId = this.territories[second].id;
        const key = `${firstId}-${secondId}`;
        if (!adjacencyCache.has(key)) {
          adjacencyCache.set(key, false);
          adjacencyCache.set(`${secondId}-${firstId}`, false);
        }
      }
    }
    this._adjacencyCache = adjacencyCache;
  }

  distributeTerritoriesAndDice(dicePerPlayer) {
    const unassigned = [...this.territories];
    for (let index = unassigned.length - 1; index > 0; index--) {
      const swapIndex = Math.floor(this.random() * (index + 1));
      [unassigned[index], unassigned[swapIndex]] = [
        unassigned[swapIndex],
        unassigned[index],
      ];
    }
    unassigned.forEach((t, i) => {
      t.owner = i % this.players.length;
      t.dice = GAME_CONFIG.initialMinDicePerTerritory;
    });

    if (this.rules.cpuBalancedInitialBonus) {
      this.optimizeInitialTerritoryOwnership();
    }

    this.players.forEach((p) => {
      const owned = this.getOwnedTerritories(p.id);
      const bonusMapForPlayers = GAME_CONFIG.bonusMap[this.players.length] || [];
      const bonus = !this.rules.cpuBalancedInitialBonus &&
        this.rules.latterBonusDice
        ? (bonusMapForPlayers[p.id] || 0)
        : 0;
      let pool =
        dicePerPlayer + bonus - owned.length * GAME_CONFIG.initialMinDicePerTerritory;

      while (pool > 0) {
        const valid = owned.filter(
          (t) => t.dice < GAME_CONFIG.initialMaxDicePerTerritory,
        );
        if (valid.length === 0) break;
        valid[Math.floor(this.random() * valid.length)].dice++;
        pool--;
      }
      this.enforceEightDiceAdjacentLimit(p.id);
      this.enforceEightDiceCountLimit(p.id);
    });

    this.applyLatterBonusDice2();
    this.applyCpuBalancedInitialBonus();
  }

  optimizeInitialTerritoryOwnership() {
    let powers = getStandardCpuPlayerPowers(this);
    let variance = this.getPlayerPowerVariance(powers);

    for (let pass = 0; pass < MAX_INITIAL_TERRITORY_SWAP_PASSES; pass++) {
      const possibleSwaps = [];
      for (let first = 0; first < this.territories.length; first++) {
        for (let second = first + 1; second < this.territories.length; second++) {
          if (
            this.territories[first].owner !== this.territories[second].owner
          ) {
            possibleSwaps.push([this.territories[first], this.territories[second]]);
          }
        }
      }

      for (let index = possibleSwaps.length - 1; index > 0; index--) {
        const swapIndex = Math.floor(this.random() * (index + 1));
        [possibleSwaps[index], possibleSwaps[swapIndex]] = [
          possibleSwaps[swapIndex],
          possibleSwaps[index],
        ];
      }

      let bestSwap = null;
      let bestPowers = powers;
      let bestVariance = variance;
      for (const [first, second] of possibleSwaps.slice(
        0,
        INITIAL_TERRITORY_SWAP_CANDIDATES,
      )) {
        [first.owner, second.owner] = [second.owner, first.owner];
        const candidatePowers = getStandardCpuPlayerPowers(this);
        [first.owner, second.owner] = [second.owner, first.owner];
        const candidateVariance = this.getPlayerPowerVariance(candidatePowers);
        if (candidateVariance < bestVariance - 1e-9) {
          bestSwap = [first, second];
          bestPowers = candidatePowers;
          bestVariance = candidateVariance;
        }
      }

      if (!bestSwap) break;
      [bestSwap[0].owner, bestSwap[1].owner] = [
        bestSwap[1].owner,
        bestSwap[0].owner,
      ];
      powers = bestPowers;
      variance = bestVariance;
    }
  }

  applyCpuBalancedInitialBonus() {
    if (!this.rules.cpuBalancedInitialBonus) return;

    let powers = getStandardCpuTurnAwarePowers(
      this,
      this.currentPlayerIndex,
    );
    let variance = this.getPlayerPowerVariance(powers);
    const totalMovableDice = this.territories.reduce(
      (total, territory) =>
        total + territory.dice - GAME_CONFIG.initialMinDicePerTerritory,
      0,
    );
    const maxTransfers = Math.min(totalMovableDice, this.players.length);

    for (let transfer = 0; transfer < maxTransfers; transfer++) {
      const baselinePowers = getStandardCpuPlayerPowers(this);
      const donorOptions = this.territories
        .filter(
          (territory) =>
            territory.dice > GAME_CONFIG.initialMinDicePerTerritory,
        )
        .map((territory) => {
          territory.dice--;
          const changedPowers = getStandardCpuPlayerPowers(this);
          territory.dice++;
          return {
            territory,
            changes: changedPowers.map(
              (power, id) => power - baselinePowers[id],
            ),
          };
        });
      const receiverOptions = this.territories
        .filter(
          (territory) =>
            territory.dice < GAME_CONFIG.initialMaxDicePerTerritory,
        )
        .map((territory) => {
          territory.dice++;
          const changedPowers = getStandardCpuPlayerPowers(this);
          territory.dice--;
          return {
            territory,
            changes: changedPowers.map(
              (power, id) => power - baselinePowers[id],
            ),
          };
        });

      const candidates = [];
      for (const donor of donorOptions) {
        for (const receiver of receiverOptions) {
          if (donor.territory.owner === receiver.territory.owner) continue;
          const estimatedPowers = powers.map(
            (power, id) => power + donor.changes[id] + receiver.changes[id],
          );
          candidates.push({
            donor,
            receiver,
            estimatedVariance: this.getPlayerPowerVariance(estimatedPowers),
          });
        }
      }
      candidates.sort(
        (first, second) =>
          first.estimatedVariance - second.estimatedVariance,
      );
      const promisingCandidates = candidates
        .filter(({ estimatedVariance }) => estimatedVariance < variance)
        .slice(0, 2);
      if (promisingCandidates.length === 0) break;

      let bestTransfer = null;
      let bestPowers = powers;
      let bestVariance = variance;
      for (const candidate of promisingCandidates) {
        candidate.donor.territory.dice--;
        candidate.receiver.territory.dice++;
        const candidatePowers = getStandardCpuTurnAwarePowers(
          this,
          this.currentPlayerIndex,
        );
        candidate.receiver.territory.dice--;
        candidate.donor.territory.dice++;

        const candidateVariance =
          this.getPlayerPowerVariance(candidatePowers);
        if (candidateVariance < bestVariance - 1e-9) {
          bestTransfer = candidate;
          bestPowers = candidatePowers;
          bestVariance = candidateVariance;
        }
      }

      if (!bestTransfer) break;
      bestTransfer.donor.territory.dice--;
      bestTransfer.receiver.territory.dice++;
      powers = bestPowers;
      variance = bestVariance;
    }
  }

  getPlayerPowerVariance(powers) {
    const average = powers.reduce((total, power) => total + power, 0) / powers.length;
    return (
      powers.reduce((total, power) => total + (power - average) ** 2, 0) /
      powers.length
    );
  }

  applyLatterBonusDice2() {
    if (
      !this.rules.latterBonusDice2 ||
      this.rules.cpuBalancedInitialBonus
    ) {
      return;
    }

    this.players.forEach((player, playerIndex) => {
      if (playerIndex === 0) return;

      const owned = this.getOwnedTerritories(player.id);
      const diceDifference = owned.reduce((total, territory) => {
        return (
          total +
          this.territories.reduce((difference, neighboringTerritory) => {
            if (
              neighboringTerritory.owner !== player.id &&
              this.areAdjacent(territory, neighboringTerritory)
            ) {
              const diceDifference =
                neighboringTerritory.dice - territory.dice;
              const adjustedDifference =
                diceDifference < 0
                  ? Math.ceil((diceDifference * 2) / 3)
                  : Math.floor((diceDifference * 2) / 3);
              return difference + adjustedDifference;
            }
            return difference;
          }, 0)
        );
      }, 0);

      let bonus = Math.max(Math.ceil((playerIndex * 4) / 3), diceDifference);
      while (bonus > 0) {
        const valid = owned.filter(
          (territory) => territory.dice < GAME_CONFIG.initialMaxDicePerTerritory,
        );
        if (valid.length === 0) break;
        valid[Math.floor(this.random() * valid.length)].dice++;
        bonus--;
      }
    });
  }

  enforceEightDiceCountLimit(pId) {
    if (!this.rules.eightDiceCountLimit) return;

    const limit = Number.isInteger(this.rules.eightDiceCountLimitValue)
      ? this.rules.eightDiceCountLimitValue
      : 1;
    const eightDiceTerritories = this.getOwnedTerritories(pId).filter(
      (territory) => territory.dice >= GAME_CONFIG.maxDicePerTerritory,
    );
    let excess = eightDiceTerritories.length - limit;

    while (excess > 0) {
      const index = Math.floor(this.random() * eightDiceTerritories.length);
      eightDiceTerritories[index].dice--;
      eightDiceTerritories.splice(index, 1);
      excess--;
    }
  }

  enforceEightDiceAdjacentLimit(pId) {
    if (!this.rules.eightDiceAdjacentLimit) return;
    if (
      this.rules.smallCountryBonus &&
      this.getMaxConnected(pId) <= this.rules.smallCountryThreshold
    ) {
      return;
    }

    const owned = this.getOwnedTerritories(pId);
    const eightDiceTerritories = owned.filter(
      (territory) => territory.dice >= GAME_CONFIG.maxDicePerTerritory,
    );
    eightDiceTerritories.forEach((territory) => {
      owned.forEach((neighbor) => {
        if (
          territory.dice >= GAME_CONFIG.maxDicePerTerritory &&
          neighbor.id !== territory.id &&
          neighbor.dice > GAME_CONFIG.eightDiceAdjacentLimit &&
          this.areAdjacent(territory, neighbor)
        ) {
          neighbor.dice = GAME_CONFIG.eightDiceAdjacentLimit;
        }
      });
    });
  }

  handleTerritoryClick(territoryId) {
    if (this.phase !== "playing") return;
    const clicked = this.territories[territoryId];
    const isOwn = clicked.owner === this.currentPlayerIndex;

    if (this.selectedTerritoryId === null) {
      if (isOwn && clicked.dice > GAME_CONFIG.minDiceToAttack) {
        this.selectedTerritoryId = clicked.id;
      }
    } else {
      const source = this.territories[this.selectedTerritoryId];
      if (clicked.id === this.selectedTerritoryId) {
        this.selectedTerritoryId = null;
      } else if (isOwn && clicked.dice > GAME_CONFIG.minDiceToAttack) {
        this.selectedTerritoryId = clicked.id;
      } else if (!isOwn && this.areAdjacent(source, clicked)) {
        this.initiateBattle(source, clicked);
      }
    }
    this.notifyStateChange();
  }

  areAdjacent(t1, t2) {
    const key = `${t1.id}-${t2.id}`;
    if (this._adjacencyCache?.has(key)) {
      return this._adjacencyCache.get(key);
    }
    return t1.hexes.some((h1) =>
      getValidNeighbors(h1.c, h1.r, this.gridWidth, this.gridHeight).some(
        (nc) => this.hexGrid[nc.col][nc.row].territoryId === t2.id,
      ),
    );
  }

  initiateBattle(source, target) {
    this.phase = "battling";
    this.selectedTerritoryId = null;
    if (this.onBattleStart) {
      this.onBattleStart(
        source,
        target,
        this.players[source.owner],
        this.players[target.owner],
      );
    }

    if (this.resolveBattlesImmediately) {
      this.resolveBattle(source, target);
      return;
    }

    setTimeout(
      () => this.resolveBattle(source, target),
      UI_CONFIG.battleAnimationMs,
    );
  }

  resolveBattle(source, target) {
    const atkRoll = this.rollDice(source.dice);
    const defRoll = this.rollDice(target.dice);

    let resultType = "";
    if (atkRoll > defRoll) {
      resultType = "win";
      target.owner = source.owner;
      target.dice = source.dice - 1;
      source.dice = 1;
      if (
        this.rules.greatPower &&
        this.getMaxConnected(source.owner) >= this.rules.greatPowerThreshold
      ) {
        this.getOwnedTerritories(source.owner).forEach((t) => {
          if (t.dice > GAME_CONFIG.greatPowerMaxDicePerTerritory) {
            t.dice = GAME_CONFIG.greatPowerMaxDicePerTerritory;
          }
        });
      }
      this.enforceEightDiceAdjacentLimit(source.owner);
    } else if (atkRoll === defRoll) {
      resultType = "draw";
      source.dice = Math.max(1, Math.floor(source.dice / 2));
      target.dice = Math.max(1, Math.floor(target.dice / 2));
    } else {
      resultType = "lose";
      source.dice = Math.max(1, Math.ceil(source.dice / 2));
    }

    // onBattleEndをasync対応 - 非同期コールバックでも動作するように
    if (this.onBattleEnd) {
      const callback = this.onBattleEnd;
      const params = [atkRoll, defRoll, resultType];
      Promise.resolve(callback(...params)).catch(err => {
        console.error('Battle end callback error:', err);
      });
    }

    const finishBattle = () => {
      this.phase = "playing";
      this.checkWinCondition();
      this.notifyStateChange();
    };

    if (this.resolveBattlesImmediately) {
      finishBattle();
      return;
    }

    setTimeout(finishBattle, UI_CONFIG.battleResultDisplayMs);
  }

  endTurn() {
    if (this.phase !== "playing") return;
    this.distributeReinforcements(this.currentPlayerIndex);

    let next = (this.currentPlayerIndex + 1) % this.players.length;
    while (this.getOwnedTerritories(next).length === 0) {
      next = (next + 1) % this.players.length;
    }
    this.currentPlayerIndex = next;
    this.selectedTerritoryId = null;
    this.notifyStateChange();
  }

  distributeReinforcements(pId) {
    const owned = this.getOwnedTerritories(pId);
    if (owned.length === 0) return;

    let count = this.getReinforcementCount(pId);
    const maxDice = this.getReinforcementMaxDice(pId);

    while (count > 0) {
      const valid = owned.filter((t) => t.dice < maxDice);
      if (valid.length === 0) break;
      valid[Math.floor(this.random() * valid.length)].dice++;
      count--;
    }
    this.enforceEightDiceAdjacentLimit(pId);
    this.enforceEightDiceCountLimit(pId);
  }

  getReinforcementCount(pId) {
    const maxConnected = this.getMaxConnected(pId);
    if (maxConnected === 0) return 0;
    if (
      this.rules.greatPower &&
      maxConnected >= this.rules.greatPowerThreshold
    ) {
      return Math.ceil(
        GAME_CONFIG.reinforcementRatio * this.rules.greatPowerThreshold,
      );
    }
    if (
      this.rules.smallCountryBonus &&
      maxConnected <= this.rules.smallCountryThreshold
    ) {
      return Math.ceil(
        GAME_CONFIG.reinforcementRatio * this.rules.smallCountryThreshold,
      );
    }
    return Math.ceil(maxConnected * GAME_CONFIG.reinforcementRatio);
  }

  getReinforcementMaxDice(pId) {
    const maxConnected = this.getMaxConnected(pId);
    return this.rules.greatPower &&
      maxConnected >= this.rules.greatPowerThreshold
      ? GAME_CONFIG.greatPowerMaxDicePerTerritory
      : GAME_CONFIG.maxDicePerTerritory;
  }

  checkWinCondition() {
    const active = new Set(this.territories.map((t) => t.owner));
    if (active.size === 1) {
      this.phase = "gameover";
      this.winner = this.players[Array.from(active)[0]];
    }
  }

  rollDice(count) {
    return Array.from(
      { length: count },
      () => Math.floor(this.random() * GAME_CONFIG.diceSides) + 1,
    ).reduce((a, b) => a + b, 0);
  }

  getOwnedTerritories(pId) {
    return this.territories.filter((t) => t.owner === pId);
  }

  getMaxConnected(pId) {
    const terrs = this.getOwnedTerritories(pId);
    if (terrs.length === 0) return 0;
    let maxConnected = 0;
    const visited = new Set();

    terrs.forEach((t) => {
      if (visited.has(t.id)) return;
      let count = 0;
      const queue = [t];
      const localVisited = new Set([t.id]);
      visited.add(t.id);

      while (queue.length > 0) {
        const curr = queue.shift();
        count++;
        // 隣接チェックにキャッシュを使用（areAdjacentメソッド経由）
        for (const other of terrs) {
          if (!localVisited.has(other.id) && this.areAdjacent(curr, other)) {
            localVisited.add(other.id);
            visited.add(other.id);
            queue.push(other);
          }
        }
      }
      if (count > maxConnected) maxConnected = count;
    });
    return maxConnected;
  }

  notifyStateChange() {
    if (this.onStateChange) this.onStateChange(this);
  }

  /**
   * 状態変更時に隣接キャッシュをクリア
   */
  _onStateChange() {
    this._clearAdjacencyCache();
  }

  createSnapshot() {
    return {
      players: this.players.map((player) => player.serialize()),
      territories: this.territories.map((territory) => territory.serialize()),
      hexGrid: this.hexGrid.map((column) =>
        column.map((hex) => (hex ? { ...hex } : null)),
      ),
      currentPlayerIndex: this.currentPlayerIndex,
      selectedTerritoryId: this.selectedTerritoryId,
      phase: this.phase,
      rules: { ...this.rules },
      winnerId: this.winner ? this.winner.id : null,
    };
  }

  applySnapshot(snapshot) {
    this.players = (snapshot.players || []).map(p => Player.deserialize(p));
    this.territories = (snapshot.territories || []).map(t => Territory.deserialize(t));
    this.hexGrid = snapshot.hexGrid || [];
    this.gridWidth = this.hexGrid.length || GAME_CONFIG.gridWidth;
    this.gridHeight = this.hexGrid[0]?.length || GAME_CONFIG.gridHeight;
    this.currentPlayerIndex = snapshot.currentPlayerIndex ?? 0;
    this.selectedTerritoryId = snapshot.selectedTerritoryId ?? null;
    this.phase = snapshot.phase || "start";
    this.rules = { ...snapshot.rules };
    this.winner =
      snapshot.winnerId === null || snapshot.winnerId === undefined
        ? null
        : this.players.find((player) => player.id === snapshot.winnerId) ||
          null;
    // 隣接キャッシュを再構築
    this._initAdjacencyCache();
    this.notifyStateChange();
  }
}
