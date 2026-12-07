import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  createCpuProfileCandidates,
  runCpuTournament,
} from "../src/ai/CpuSimulation.js";
import { STANDARD_CPU_PROFILE } from "../src/ai/StandardCpu.js";

function readOptions(args) {
  const options = {
    games: 10,
    players: 2,
    seed: 1,
    maxTurns: 500,
    candidates: 0,
    output: null,
  };
  const keys = new Map([
    ["--games", "games"],
    ["--players", "players"],
    ["--seed", "seed"],
    ["--max-turns", "maxTurns"],
    ["--candidates", "candidates"],
    ["--output", "output"],
  ]);

  for (let index = 0; index < args.length; index++) {
    const key = keys.get(args[index]);
    if (!key || index + 1 >= args.length) {
      throw new Error(`Unknown or incomplete option: ${args[index]}`);
    }
    const value = args[++index];
    if (key === "output") {
      options.output = value;
      continue;
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`${args[index - 1]} must be a safe integer`);
    }
    options[key] = parsed;
  }
  return options;
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const profiles = [
    STANDARD_CPU_PROFILE,
    ...createCpuProfileCandidates({
      count: options.candidates,
      seed: options.seed + 1,
    }),
  ];
  const tournament = runCpuTournament({
    profiles,
    gamesPerProfile: options.games,
    playerCount: options.players,
    seed: options.seed,
    maxTurns: options.maxTurns,
    recordActions: Boolean(options.output),
    includeGames: Boolean(options.output),
    onGameComplete: (result, progress) => {
      const winner =
        result.winnerId === null
          ? "勝者なし"
          : `勝者 CPU ${result.winnerId + 1}`;
      console.log(
        `対局完了 ${progress.completedGames}/${progress.totalGames}` +
          ` | ${progress.profile} ${progress.gameNumber}/${progress.gamesPerProfile}` +
          ` | ${result.status} | ${winner} | ${result.turnCount}ターン`,
      );
    },
  });

  if (options.output) {
    const outputPath = resolve(options.output);
    const lines = tournament.games.map((game) => JSON.stringify(game));
    await writeFile(outputPath, `${lines.join("\n")}\n`, "utf8");
    console.log(`対局記録を保存しました: ${outputPath}`);
  }
  console.log(JSON.stringify(tournament.summaries, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
