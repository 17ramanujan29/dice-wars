/**
 * ゲーム設定 - 単一の設定ソース
 * 
 * すべての設定はここからエクスポートされる名前空間付きオブジェクトを通じてアクセスします。
 * 従来の個別エクスポートも後方互換性のために維持しています。
 */

// ゲームプレイ関連の設定
export const GAME_CONFIG = {
  // グリッド・マップ生成パラメータ
  gridWidth: 40,
  gridHeight: 30,
  targetHexesPerTerritory: 18,
  initialTerritoriesPerPlayer: 9,
  mapGenerationMaxRetries: 50,
  mapGenerationMaxAttempts: 10,
  maxMapCells: 17_000,

  // ダイス・ルール数値
  diceSides: 6,
  minDicePerTerritory: 1,
  maxDicePerTerritory: 8,
  initialMinDicePerTerritory: 2,
  initialMaxDicePerTerritory: 5,
  initialMaxDice: 5,
  minDiceToAttack: 1, // 攻撃を行うために最低限必要なダイス数
  reinforcementRatio: 2 / 3, // 増援計算比率 (2/3)

  // 特殊ルール閾値デフォルト
  greatPowerMaxDicePerTerritory: 8,
  greatPowerThreshold: 16,
  smallCountryThreshold: 5,
  eightDiceAdjacentLimit: 7,

  // プレイヤー人数ごとの初期領土・総ダイス数設定
  playerSetupMap: new Proxy({
    2: { terr: 18, dice: 30 },
    3: { terr: 27, dice: 30 },
    4: { terr: 36, dice: 30 },
  }, {
    get(setups, count) {
      if (Reflect.has(setups, count)) return Reflect.get(setups, count);
      if (typeof count !== "string") return undefined;
      const playerCount = Number(count);
      return Number.isSafeInteger(playerCount) && playerCount >= 2
        ? {
          terr: playerCount * GAME_CONFIG.initialTerritoriesPerPlayer,
          dice: 30,
        }
        : undefined;
    },
  }),

  // プレイヤー人数ごとの後手ボーナスダイス配置
  bonusMap: new Proxy({
    2: [0, 4],
    3: [0, 3, 6],
    4: [0, 2, 4, 6],
  }, {
    get(bonuses, count) {
      if (Reflect.has(bonuses, count)) return Reflect.get(bonuses, count);
      if (typeof count !== "string") return undefined;
      const playerCount = Number(count);
      if (!Number.isSafeInteger(playerCount) || playerCount < 5) {
        return undefined;
      }
      return Array.from({ length: playerCount }, (_, turn) => turn);
    },
  }),
};

// レンダリング関連の設定
export const RENDER_CONFIG = {
  // ヘックス描画
  initialHexSize: 16,
  minHexSize: 12,
  yScale: 0.8,
  mapPadding: 20,
  minAvailableWidth: 100,

  // ズーム関連
  minScale: 0.6,
  maxScale: 2.5,
  wheelZoomFactor: 1.12,

  // 立体ダイス描画パラメータ
  diceDoubleColumnThreshold: 5, // 5個以上で2列にスタック
  diceColumnMaxCount: 4, // 1列あたりの最大スタック数
  shadePercentTop: 30,
  shadePercentLeft: -5,
  shadePercentRight: -25,

  // カラーパレット
  colors: ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22'],
  borderColors: ['#c0392b', '#2980b9', '#27ae60', '#f39c12'],
  selectedHighlight: 'rgba(255, 255, 255, 0)',
  targetHighlight: 'rgba(150, 150, 150, 0.5)',
  neutralColor: '#95a5a6',
};

// UI関連の設定
export const UI_CONFIG = {
  clickTolerance: 5, // ドラッグと判定しないピクセル距離
  touchDebounceMs: 500, // タッチ後の擬似マウスイベント無視時間
  battleSelectionMs: 600, // CPUの攻撃元・攻撃先を表示する時間
  turnChangeDisplayMs: 1400, // ターン変更エフェクトの表示時間
  battleAnimationMs: 800, // 戦闘演出のシェイク時間
  battleResultDisplayMs: 1500, // 戦闘結果表示時間
};

// 統合CONFIGオブジェクト（名前空間アクセス用）
// 例: CONFIG.game.gridWidth, CONFIG.render.colors, CONFIG.ui.clickTolerance
export const CONFIG = {
  game: GAME_CONFIG,
  render: RENDER_CONFIG,
  ui: UI_CONFIG,
};

// 後方互換性のためのエイリアス
// 従来のimport { GAME_CONFIG }からのアクセスを維持