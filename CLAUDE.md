# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 概要

AKAI **APC mini mk2**（8x8 RGB パッド + 9 本フェーダー）を Node.js から MIDI で駆動する実験用スクリプト集。ビルド工程もテストもなく、各 `.mjs` を `node` で直接実行する。依存は `@julusian/midi` のみ（ネイティブモジュール）。

## コマンド

```bash
npm install              # ネイティブバインディングを含む依存の取得
node list-midi.mjs       # 接続中の MIDI 入出力ポート一覧（まずこれで実機を確認）
node fader-monitor.mjs   # 12 秒間 MIDI 入力を記録し、status/data1 ごとの値域を集計
node light-test.mjs      # ポート×チャンネルの組み合わせを 2.5 秒ずつ試して点灯条件を切り分ける
node scroll-text.mjs      # 既定文字列 "UILab" をスクロール
node scroll-text.mjs Lab # 任意文字列（FONT に定義済みの文字のみ）
node ripple.mjs          # パッドをタップすると波紋が広がり、壁で跳ね返る
```

`physical-buttons/index.html` は別系統の Web 実験（three.js + AudioWorklet の物理モデル音源ボタン、Web MIDI 対応）。単一 HTML で、`python3 -m http.server` で配信して開く。DSP は `<script id="dsp">` にあり、ワークレットと画面側（音量の較正・面の揺れ）で共有している。

`package.json` は `"type": "commonjs"` だが、全スクリプトが `.mjs` 拡張子なので ESM として動く。新規スクリプトも `.mjs` にすること。

## ハードウェア固有の知見（実機で確認済み・推測で書き換えないこと）

APC mini mk2 は OS 上に **`Control` と `Notes` の 2 ポート**を見せる。ポート番号は環境で変わるため、全スクリプトが `getPortName(i).includes('Control')` のような**名前部分一致でポートを探す**。この探索パターンを踏襲すること。

- **LED 出力は `Control` ポート宛**。`Notes` ポートに送っても点灯しない（`light-test.mjs` がこの切り分け用）。
- **フェーダー入力も `Control` ポート**、CC 48-55 が 8 本、CC 56 がマスター。
- パッドは note 0-63、**左下が 0** で右方向・上方向に増える。画面座標 (x, y) からは `note = (7 - y) * 8 + x`。
- Note On の**チャンネルが表示モードを決める**: ch1-7 (`0x90`-`0x96`) = 輝度 10%〜100%、ch8-11 = パルス、ch12-16 = 点滅。
- **ベロシティが色番号**（Launchpad 互換パレット）。

## `scroll-text.mjs` の構造

パイプラインは 文字列 → `FONT`（5x7 の `'#'`/`'.'` 行配列） → `glyphColumns` で列ごとの 7bit マスク → `strip`（前後を空 8 列で挟んだ全列） → 40ms の `setInterval` で `offset` を進めながら 8 列の窓を切り出して描画。

- **差分送信**: `prev[64]` に前フレームの `status:velocity` を保持し、変化したパッドだけ `sendMessage` する。パッド描画を追加する際もこの `send()` を経由すること（毎フレーム 64 メッセージ流すと詰まる）。
- **フェーダーの物理位置は読めない**ため、起動時は `fader` オブジェクトの決め打ち初期値で動き、CC を受信して初めて実値に追従する。
- 終了時は SIGINT/SIGTERM で全 64 パッドに消灯を送ってからポートを閉じる。長時間点灯させるスクリプトには同様の後始末を入れること。

## コードスタイル

小さなアロー関数と `Array.from({ length: n }, ...)` を多用する簡潔な関数型スタイル。コメントは日本語で「なぜそうしているか」を書く（例: 「Notes 宛では点灯しない」）。セミコロンなし。
