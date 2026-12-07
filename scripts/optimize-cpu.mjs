import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runCpuEvolution } from "../src/ai/CpuSimulation.js";

function readOptions(args) {
  const options = {
    generations: 5,
    population: 8,
    elite: null,
    games: 10,
    players: 2,
    seed: 1,
    maxTurns: 500,
    validationGames: null,
    variation: 0.2,
    output: "best-cpu-profile.json",
    profileOutput: "src/ai/cpu-profile.js",
  };
  const keys = new Map([
    ["--generations", "generations"],
    ["--population", "population"],
    ["--elite", "elite"],
    ["--games", "games"],
    ["--players", "players"],
    ["--seed", "seed"],
    ["--max-turns", "maxTurns"],
    ["--validation-games", "validationGames"],
    ["--variation", "variation"],
    ["--output", "output"],
    ["--profile-output", "profileOutput"],
  ]);

  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    const key = keys.get(option);
    if (!key || index + 1 >= args.length) {
      throw new Error(`Unknown or incomplete option: ${option}`);
    }
    const value = args[++index];
    if (key === "output" || key === "profileOutput") {
      options[key] = value;
      continue;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${option} must be a number`);
    }
    if (key !== "variation" && !Number.isSafeInteger(parsed)) {
      throw new Error(`${option} must be a safe integer`);
    }
    options[key] = parsed;
  }
  return options;
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const result = runCpuEvolution({
    generations: options.generations,
    populationSize: options.population,
    eliteCount:
      options.elite ?? Math.max(1, Math.floor(options.population / 2)),
    gamesPerProfile: options.games,
    playerCount: options.players,
    seed: options.seed,
    maxTurns: options.maxTurns,
    validationGames: options.validationGames ?? options.games,
    variation: options.variation,
    onGameComplete: (game, progress) => {
      const winner =
        game.winnerId === null ? "勝者なし" : `勝者 CPU ${game.winnerId + 1}`;
      console.log(
        `対局完了 ${progress.completedGames}/${progress.totalGames}` +
          ` | ${progress.stage === "training" ? `世代 ${progress.generation}` : "検証"}` +
          ` | ${progress.profile} ${progress.gameNumber}/${progress.gamesPerProfile}` +
          ` | ${game.status} | ${winner} | ${game.turnCount}ターン`,
      );
    },
  });
  const outputPath = resolve(options.output);
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  const profileOutputPath = resolve(options.profileOutput);
  const profileSource =
    `export const CPU_PROFILE_WEIGHTS = Object.freeze(${JSON.stringify(
      result.bestProfile.weights,
      null,
      2,
    )});\n`;
  await writeFile(profileOutputPath, profileSource, "utf8");

  for (const generation of result.history) {
    console.log(
      `世代 ${generation.generation}: 勝率 ${(generation.best.winRate * 100).toFixed(1)}%` +
        ` / 平均スコア ${(generation.best.averageScore * 100).toFixed(1)}%`,
    );
  }
  console.log(
    `検証: 勝率 ${(result.validation.winRate * 100).toFixed(1)}%` +
      ` / 平均スコア ${(result.validation.averageScore * 100).toFixed(1)}%` +
      ` (${result.validation.games}局)`,
  );
  console.log(`最良プロファイルを保存しました: ${outputPath}`);
  console.log(`標準CPUへ適用しました: ${profileOutputPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
