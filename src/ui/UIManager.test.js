/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UIManager } from "./UIManager.js";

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
