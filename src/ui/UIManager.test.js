/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UIManager } from "./UIManager.js";
import {
  getStandardCpuPlayerPowers,
  getStandardCpuTurnAwarePowers,
} from "../ai/StandardCpu.js";

describe("UIManager game result screen", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="game-result-screen" class="hidden"></div>
      <div id="quit-modal"></div>
      <button id="end-turn-btn"></button>
      <p id="game-result-winner"></p>
      <ol id="game-result-players"></ol>
      <button id="result-to-title-btn"></button>
    `;
  });

  it("shows the winner and final standings, then returns to the title", () => {
    const ui = new UIManager();
    const players = [
      { id: 0, name: "Player 1", color: "red" },
      { id: 1, name: "Player 2", color: "blue" },
      { id: 2, name: "Player 3", color: "green" },
    ];
    const territories = [
      { owner: 0, dice: 3 },
      { owner: 1, dice: 2 },
      { owner: 1, dice: 4 },
      { owner: 2, dice: 5 },
      { owner: 2, dice: 6 },
      { owner: 2, dice: 7 },
    ];
    const state = {
      players,
      winner: players[1],
      getOwnedTerritories: (playerId) =>
        territories.filter((territory) => territory.owner === playerId),
    };
    const onReturnToTitle = vi.fn();

    ui.updateGameState({ ...state, phase: "gameover" }, onReturnToTitle);

    expect(document.getElementById("game-result-screen").classList.contains("hidden")).toBe(
      false,
    );
    expect(document.getElementById("game-result-winner").textContent).toBe(
      "Player 2 の勝利！",
    );
    expect(
      [...document.querySelectorAll("#game-result-players li")].map(
        (item) =>
          [...item.children].map((element) => element.textContent),
      ),
    ).toEqual([
      ["優勝　Player 2", "2領土 / 🎲6"],
      ["2位　Player 3", "3領土 / 🎲18"],
      ["3位　Player 1", "1領土 / 🎲3"],
    ]);

    document.getElementById("result-to-title-btn").click();
    expect(onReturnToTitle).toHaveBeenCalledOnce();
  });
});

describe("UIManager in-game controls", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="start-screen"></div>
      <div id="game-result-screen" class="hidden"></div>
      <div id="settings-modal" class="hidden"></div>
      <button id="end-turn-btn" class="hidden"></button>
      <button id="in-game-settings-btn" class="hidden"></button>
      <button id="quit-game-btn" class="hidden"></button>
      <h3 id="quit-confirmation-title"></h3>
    `;
  });

  it("shows rules and offers leaving instead of ending for spectators", () => {
    const ui = new UIManager();

    ui.showInGameUI({ spectator: true });

    expect(document.getElementById("in-game-settings-btn").classList.contains("hidden")).toBe(
      false,
    );
    expect(document.getElementById("end-turn-btn").style.display).toBe("none");
    expect(document.getElementById("quit-game-btn").textContent).toBe("ゲーム退出");
    expect(document.getElementById("quit-confirmation-title").textContent).toBe(
      "ゲームから退出しますか？",
    );
  });

  it("keeps end-game wording for players", () => {
    const ui = new UIManager();

    ui.showInGameUI();

    expect(document.getElementById("quit-game-btn").textContent).toBe("ゲーム終了");
    expect(document.getElementById("quit-confirmation-title").textContent).toBe(
      "ゲームを終了しますか？",
    );
  });
});

describe("UIManager safe text rendering", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="turn-info"></div>
      <div id="player-stats"></div>
      <button id="end-turn-btn"></button>
      <div id="turn-change-effect"><span id="turn-change-name"></span></div>
      <div id="game-start-effect"><span id="game-start-subtitle"></span></div>
      <div id="self-player-badge"></div>
    `;
  });

  it("renders untrusted names as text instead of HTML", () => {
    const ui = new UIManager();
    const hostileName = '<img src=x onerror="window.__xss=true">';
    const state = {
      phase: "playing",
      currentPlayerIndex: 0,
      players: [{ id: 0, name: hostileName, color: "red" }],
      rules: {},
      getOwnedTerritories: () => [{ owner: 0, dice: 2 }],
      getMaxConnected: () => 1,
    };

    ui.updateGameState(state, vi.fn(), false);

    expect(document.querySelector("#turn-info").textContent).toContain(hostileName);
    expect(document.querySelector("#player-stats img")).toBeNull();
    expect(document.querySelector("#player-stats").textContent).toContain(hostileName);
  });

  it("shows CPU board evaluation in spectator mode", () => {
    const ui = new UIManager();
    const state = {
      phase: "playing",
      currentPlayerIndex: 0,
      turnOrder: [0, 1],
      players: [
        { id: 0, name: "Player 1", color: "red" },
        { id: 1, name: "Player 2", color: "blue" },
      ],
      territories: [
        { id: 0, owner: 0, dice: 3, hexes: [{ c: 0, r: 0 }] },
        { id: 1, owner: 1, dice: 2, hexes: [{ c: 1, r: 0 }] },
      ],
      rules: {},
      getOwnedTerritories: (playerId) =>
        stateTerritories.filter((territory) => territory.owner === playerId),
      getMaxConnected: () => 1,
      areAdjacent: () => false,
      getReinforcementCount: () => 1,
      getReinforcementMaxDice: () => 8,
    };
    const stateTerritories = state.territories;

    ui.updateGameState(state, vi.fn(), false, true);

    expect(document.querySelector("#player-stats").textContent).toContain("盤面評価:");
  });

  it("displays turn-aware board evaluation instead of static evaluation in spectator mode", () => {
    const ui = new UIManager();
    const stateTerritories = [
      { id: 0, owner: 0, dice: 8, hexes: [{ c: 0, r: 0 }] },
      { id: 1, owner: 1, dice: 1, hexes: [{ c: 1, r: 0 }] },
    ];
    const state = {
      phase: "playing",
      currentPlayerIndex: 0,
      turnOrder: [0, 1],
      players: [
        { id: 0, name: "Player 1", color: "red" },
        { id: 1, name: "Player 2", color: "blue" },
      ],
      territories: stateTerritories,
      rules: {},
      getOwnedTerritories: (playerId) =>
        stateTerritories.filter((territory) => territory.owner === playerId),
      getMaxConnected: (playerId) =>
        stateTerritories.filter((territory) => territory.owner === playerId).length,
      areAdjacent: (first, second) => first.id !== second.id,
      getReinforcementCount: () => 0,
      getReinforcementMaxDice: () => 8,
      enforceEightDiceAdjacentLimit: () => {},
      distributeReinforcements: () => {},
    };

    const expectedTurnAware = getStandardCpuTurnAwarePowers(state, 0);
    const staticPowers = getStandardCpuPlayerPowers(state);
    expect(expectedTurnAware[0]).not.toBeCloseTo(staticPowers[0], 1);

    ui.updateGameState(state, vi.fn(), false, true);

    const evaluationTexts = [
      ...document.querySelectorAll("#player-stats span.text-yellow-300"),
    ].map((el) => el.textContent);
    expect(evaluationTexts).toEqual([
      `盤面評価: ${expectedTurnAware[0].toFixed(1)} pt`,
      `盤面評価: ${expectedTurnAware[1].toFixed(1)} pt`,
    ]);
  });

  it("shows player stats in turn order", () => {
    const ui = new UIManager();
    const state = {
      phase: "playing",
      currentPlayerIndex: 1,
      turnOrder: [1, 0],
      players: [
        { id: 0, name: "Player 1", color: "red" },
        { id: 1, name: "Player 2", color: "blue" },
      ],
      rules: {},
      getOwnedTerritories: (playerId) => [{ owner: playerId, dice: 2 }],
      getMaxConnected: () => 1,
    };

    ui.updateGameState(state, vi.fn(), false);

    expect(document.querySelector("#player-stats").textContent).toMatch(/Player 2.*Player 1/s);
  });

  it("shows the self player and game start effect", () => {
    const ui = new UIManager();

    ui.setSelfPlayer({ name: "Player 2", color: "blue" });
    ui.showGameStart("Online Match", vi.fn());

    expect(document.getElementById("self-player-badge").textContent).toBe("あなた: Player 2");
    expect(document.getElementById("game-start-subtitle").textContent).toBe("Online Match");
    expect(document.getElementById("game-start-effect").classList.contains("active")).toBe(true);
  });

  it("shows the new player when the turn changes", () => {
    const ui = new UIManager();
    const state = {
      phase: "playing",
      currentPlayerIndex: 0,
      players: [
        { id: 0, name: "Player 1", color: "red" },
        { id: 1, name: "Player 2", color: "blue" },
      ],
      rules: {},
      getOwnedTerritories: (playerId) =>
        [{ owner: playerId, dice: 2 }],
      getMaxConnected: () => 1,
    };

    ui.updateGameState(state, vi.fn(), false);
    ui.updateGameState({ ...state, currentPlayerIndex: 1 }, vi.fn(), false);

    expect(document.getElementById("turn-change-name").textContent).toBe("Player 2's");
    expect(document.getElementById("turn-change-effect").classList.contains("active")).toBe(true);
  });
});

describe("UIManager room code copy status", () => {
  it("announces copy success and failure with matching status colors", () => {
    document.body.innerHTML = '<p id="room-code-copy-status"></p>';
    const ui = new UIManager();
    const status = document.getElementById("room-code-copy-status");

    ui.showRoomCodeCopyStatus("ルームコードをコピーしました。");
    expect(status.textContent).toBe("ルームコードをコピーしました。");
    expect(status.classList.contains("text-green-300")).toBe(true);

    ui.showRoomCodeCopyStatus("コピーできませんでした。", true);
    expect(status.textContent).toBe("コピーできませんでした。");
    expect(status.classList.contains("text-red-300")).toBe(true);
    expect(status.classList.contains("text-green-300")).toBe(false);
  });
});
