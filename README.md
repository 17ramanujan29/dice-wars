# dice-wars

## ローカル開発

ゲーム画面とCloudflare Workerをそれぞれ起動します。

```powershell
# ターミナル1: リポジトリのルート
npm run dev

# ターミナル2: リポジトリのルート
npm --prefix server run dev
```

ローカルのゲーム画面は通常 `http://localhost:5173`、Worker APIは `http://127.0.0.1:8787` です。画面側はlocalhostで起動した場合にWorkerの標準URLへ接続します。それ以外の環境では、フロントエンドのビルド環境変数 `VITE_GAME_SERVER_URL` にWorkerのベースURLを設定してください。Cloudflare Pagesではプロジェクトの **Settings > Environment variables** から設定します。URLには `/api` を含めません。

GitHub Pages の `https://17ramanujan29.github.io` はWorkerで許可済みです。本番フロントエンドで `pages.dev` / `workers.dev` 以外の独自ドメインを使う場合は、WorkerのCloudflareダッシュボードで `FRONTEND_ORIGINS` を環境変数として追加し、許可するオリジンをカンマ区切りで指定してください（例: `https://game.example.com`）。URLのパスや末尾の `/` は含めません。

画面ごとのURLは `/`（ホーム）、`/local/setup`、`/local/game`、`/online/setup`、`/online/lobby/{roomId}`、`/online/game/{roomId}`、`/spectate`、`/spectate/game/{roomId}` です。GitHub Pagesの直リンク・再読み込み用に `public/404.html` のフォールバックを含みます。ローカル対戦はタブ内に盤面を保存して再読み込み後も復帰し、オンライン対戦はタブ内の認証情報を使ってサーバー上の最新状態に再接続します。オンライン接続が切れてから30秒以内に復帰できない場合は試合終了になります。

## さいころで領土を支配するゲーム

基本ルール
大まかな流れは通常のDice Warsと同じ

ターン終了時、連続領土数の3分の2を切り上げた数だけダイスが付与される

一つの領土におけるダイスの数は最大8個

---

ローカルルール

プレイヤー人数にかかわらず、各プレイヤーは初期領土を9個、基本ダイスを30個持って開始します。マップは人数に応じて拡張されます。後手ボーナス1を有効にした場合、2〜4人戦では従来の配置（2人: `0, 4`、3人: `0, 3, 6`、4人: `0, 2, 4, 6`）を使い、5人以上では1人目から席順ごとにボーナスを1個ずつ増やします（5人: `0, 1, 2, 3, 4`）。

攻撃が失敗したときは、攻撃した側のダイスの量を切り上げ半減（攻撃不利是正）

引き分け時は、攻撃側と防御側のダイスの量をどちらも切り捨て半減（攻撃不利是正）

連続領土が5以下のプレイヤーは、自分のターン終了時のダイスが4個付与される（ジリ貧是正）

連続領土が14以上のプレイヤーは、（ジリ貧是正）

---

ターミナル操作
npm run dev : 開発サーバーを立ち上げる。停止したいときはctrl + c　を押し、y を入力してenterを押します。
npm run build : ファイル分割を1つにまとめた最終コードがdistリポジトリにindex.htmlとして生成される

---

改善案

## オンライン対戦

Cloudflare Workers + Durable Objectsを利用するオンライン対戦に対応しています。開始画面で「オンライン対戦」を選び、ホストは「ルームを作成」、参加者はホストから共有された数字6桁のルームコードを入力して参加します。

ローカル対戦では、参加人数とCPU人数を指定できます。マップは18ヘックスの領土9個/人を収めるよう、40×30セルを人数に応じて拡大します。最大人数は、起動時間を2秒以内に抑えることを目標に、VS Code内蔵ブラウザー（Windows、Chrome 150 / Electron 43、16論理CPU、報告メモリ16GB）でゲーム開始操作から盤面表示までを実測して決めています。56人では6回の計測が1.60〜1.78秒、60人では8回の計測が1.73〜2.14秒、66人では4回の計測が2.39〜2.54秒でした。この結果から、計測範囲内で2秒以内を保ち余裕を持たせるため、マップ総容量を17,000セルに制限します。56人では150×113=16,950セル、57人では151×114=17,214セルとなるため、現在の最大人数は56人です。この計測は上記環境での基準値であり、低性能端末で同じ起動時間を保証するものではありません。人数入力にはこの上限が適用され、CPU人数は参加人数以下に制限されます。CPU人数を参加人数と同じにすると、CPU同士の対戦を画面上で観戦できます。オンライン対戦では、ホストがロビーでCPUを追加・削除できます。CPUは現在、標準プロファイルで攻撃の期待効用を評価して行動します。

### CPU自動対戦と記録

画面を使わずにCPU同士の対局を実行し、各対局が終わるたびにターミナルへ進捗を表示して勝率などを測定できます。

```powershell
# 標準CPU同士の対局を10局実行し、集計を表示
npm run simulate:cpu

# 2人対戦を100局実行。seedを指定すると同じ対局条件を再現可能
npm run simulate:cpu -- --games 100 --players 2 --seed 42

# 標準プロファイルとウェイト候補8個を同じ条件で比較
npm run simulate:cpu -- --games 40 --players 2 --seed 42 --candidates 8

# 8候補を5世代進化させ、別seedで検証して標準CPUに自動適用
npm run optimize:cpu -- --generations 5 --population 8 --games 20 --players 2 --seed 42

# 各行に1対局の盤面・行動・戦闘結果を記録するJSONLを出力
npm run simulate:cpu -- --games 100 --players 2 --seed 42 --output cpu-selfplay.jsonl
```

`--players` は2人以上（マップ容量の上限あり）、`--max-turns` は1局あたりのターン上限、`--candidates` は標準CPUと比較するランダムなウェイト候補数です。候補ごとに席順を交代し、同じseedを使って対戦条件を揃えます。上限に達した対局は勝敗確定の対局と区別して集計します。JSONLにはseed、ルール、マップ隣接情報、CPUプロファイルとウェイト、各行動直前の盤面、選択行動、戦闘結果を保存するため、対局の再現や将来の学習データ作成に利用できます。記録ファイルは自動生成・追跡対象にはせず、必要な場所に出力してください。

CPUプロファイルの比較には `src/ai/CpuSimulation.js` の `runCpuTournament` を利用できます。候補プロファイルを標準CPUと対戦させ、候補の席順を交代しながら、勝率・平均スコア・平均ターン数を集計します。これは学習そのものではなく、既存評価ウェイトを比較・調整するための基盤です。

`npm run optimize:cpu` は候補の生成・対戦・上位候補の選択・ウェイト変異を複数世代繰り返す進化的な調整を実行します。各訓練対局と検証対局の終了時に、世代・候補・勝敗または上限到達をターミナルに表示します。最良候補は学習時と異なるseedで追加検証し、結果JSONを `best-cpu-profile.json` に、標準CPUが読み込むウェイトを `src/ai/cpu-profile.js` に自動保存します。`--output` で結果JSONを、`--profile-output` で標準CPU適用先を変更できます。`--population` は候補数、`--elite` は次世代へ残す上位数、`--variation` はウェイト変異幅（0より大きく1以下）です。適用後のウェイトは次回のアプリ起動・ビルドから使われます。検証成績を確認し、意図しない結果なら `src/ai/cpu-profile.js` の変更を戻すか、既知の良いプロファイルを適用してください。

ロビーでは2人以上が参加でき、現在の参加人数を表示します。ホストがゲーム開始を押すと、その時点の人数で対戦人数を確定します。ゲーム状態と操作検証はサーバーが管理し、接続中のプレイヤーと観戦者へ同期します。ゲーム中のモード選択から観戦可能な部屋を一覧でき、観戦者は読み取り専用です。マップ容量（現在は最大66人）を超える人数はロビーに追加できません。

複数端末で試す場合は、各端末からゲーム画面とWorker APIの両方に接続できる必要があります。公開環境ではHTTPS/WSSを使用してください。接続が一時的に切れた場合やページを再読み込みした場合は、30秒以内であれば保存済みのサーバー状態へ再接続を試みます。ホスト移譲、CPU引き継ぎにはまだ対応していません。

## Cloudflare対戦サーバー（試験実装）

`server/` にCloudflare Workers + Durable Objectsを使う対戦サーバーを追加しています。Workerが接続口を担当し、ルームごとのDurable Objectが対戦状態を管理します。ゲーム状態はDurable ObjectsのSQLiteストレージに保存され、WebSocketの休止・再開後にも読み戻します。観戦者の操作要求はサーバー側で拒否します。

### ローカル起動

```powershell
cd server
npm run dev
```

ローカルWorkerは通常 `http://localhost:8787` で起動します。`GET /health` が `{"status":"ok"}` を返せば起動確認できます。Cloudflareへの公開は、実装とローカル検証が済んだ後に `npm run deploy` で行います。

### API

- `GET /api/rooms` — 観戦可能なゲーム中ルーム一覧
- `POST /api/rooms` — ルーム作成。JSON本文は `{"name":"表示名"}`。返された `roomId` と `token` を保管します。
- `POST /api/rooms/{roomId}/join` — 待機中ルームへプレイヤー参加。JSON本文は `{"name":"表示名"}`。
- `POST /api/rooms/{roomId}/spectate` — ゲーム中ルームへ観戦接続するためのトークンを取得。
- `GET /api/rooms/{roomId}/ws` — WebSocket接続。接続後、`{"type":"authenticate","token":"..."}` を送ります。

認証後のWebSocketメッセージ:

- ホスト: `{"type":"set-rules","rules":{...}}`、`{"type":"start-game"}`
- ホスト: `{"type":"add-cpu"}`、`{"type":"remove-cpu"}` — ロビーにCPUを追加・削除
- プレイヤー: `{"type":"action-request","action":"territory-click","territoryId":0}` または `{"type":"action-request","action":"end-turn"}`
- プレイヤー: `{"type":"end-game"}` — 試合終了を全参加者と観戦者に通知
- サーバー: `session`、`lobby-state`、`game-start`、`battle-start`、`battle-end`、`state-sync`、`game-ended`、`error`

ルーム一覧画面と既存のオンライン対戦画面はこのAPIへ接続されています。APIトークンはサーバーが一時的なルームセッションごとに発行し、クライアントへ返します。Cloudflare API秘密鍵などの管理用認証情報をクライアントコードへ埋め込まないでください。

Cloudflare無料枠は上限超過時にリクエストが失敗する場合があるため、試験運用向けです。最新の制限は[Workers料金](https://developers.cloudflare.com/workers/platform/pricing/)と[Durable Objects料金](https://developers.cloudflare.com/durable-objects/platform/pricing/)を確認してください。
