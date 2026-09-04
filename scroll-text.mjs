import midi from '@julusian/midi'

// APC mini mk2 の 8x8 パッドは note 0-63、左下が 0 で右上に向かって増える。
// LED 制御は Notes ポートではなく Control ポート宛に送る（Notes 宛では点灯しない）。
// Note On のチャンネルが表示モードを決める:
//   ch1-7 (0x90-0x96) = 輝度 10%〜100% / ch8-11 = パルス / ch12-16 = 点滅
// ベロシティが色番号（Launchpad 互換のパレット）。
const PALETTE = [5, 9, 13, 21, 37, 45, 49, 53] // 赤 橙 黄 緑 水 青 紫 桃
const PULSE = 0x99
const BLINK = 0x9d

// フェーダーは Control ポートの CC 48-55（8本）と CC 56（マスター）。
const FADER = {
  speed: 48, // スクロール速度（0 で停止）
  position: 49, // 停止中の手動スクロール位置
  hue: 50, // 色相シフト（パレットの開始位置）
  gradient: 51, // グラデーションの幅（何列で 1 色か）
  waveAmp: 52, // 縦うねりの振幅
  waveSpeed: 53, // 縦うねりの速さ
  background: 54, // 消灯部分をうっすら光らせる
  mode: 55, // 通常 / パルス / 点滅
  master: 56, // マスター輝度（0 で全消灯）
}

// 5x7 フォント（上の行から）。列単位のビットマスクに変換して使う。
const FONT = {
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
  L: ['#...', '#...', '#...', '#...', '#...', '#...', '####'],
  a: ['....', '....', '.##.', '...#', '.###', '#..#', '.###'],
  b: ['#...', '#...', '###.', '#..#', '#..#', '#..#', '###.'],
  ' ': ['..', '..', '..', '..', '..', '..', '..'],
}

// 文字を「列の配列」に展開する。各列は 7bit（bit0 が上の行）。
const glyphColumns = (rows) => {
  const width = Math.max(...rows.map((r) => r.length))
  return Array.from({ length: width }, (_, x) =>
    rows.reduce((bits, row, y) => (row[x] === '#' ? bits | (1 << y) : bits), 0)
  )
}

const buildColumns = (text) => {
  const cols = []
  for (const ch of text) {
    const rows = FONT[ch]
    if (!rows) throw new Error(`フォント未定義の文字: ${ch}`)
    cols.push(...glyphColumns(rows), 0) // 文字間に 1 列の隙間
  }
  return cols
}

const text = process.argv[2] ?? 'UILab'
// 右から入って左へ抜けるよう、前後を空列で挟む
const strip = [...Array(8).fill(0), ...buildColumns(text), ...Array(8).fill(0)]
const span = strip.length - 7 // スクロール 1 周分の列数

const findPort = (dev, name) =>
  Array.from({ length: dev.getPortCount() }, (_, i) => i).find((i) =>
    dev.getPortName(i).includes(name)
  )

const output = new midi.Output()
const input = new midi.Input()
const outIndex = findPort(output, 'APC mini mk2 Control')
const inIndex = findPort(input, 'APC mini mk2 Control')
if (outIndex === undefined || inIndex === undefined) {
  console.error('APC mini mk2 の Control ポートが見つかりません')
  process.exit(1)
}
output.openPort(outIndex)
input.openPort(inIndex)

// フェーダーは物理位置を読めないので、初期値は無難なところに置く
const fader = { speed: 64, position: 0, hue: 0, gradient: 64, waveAmp: 0, waveSpeed: 64, background: 0, mode: 0, master: 127 }
const byCc = Object.fromEntries(Object.entries(FADER).map(([k, cc]) => [cc, k]))

input.on('message', (_dt, [status, cc, value]) => {
  if (status !== 0xb0) return
  const key = byCc[cc]
  if (key) fader[key] = value
})

const scale = (value, max) => Math.min(max, Math.floor((value / 127) * (max + 1)))

// 送信量を抑えるため、前フレームと違うパッドだけ送る
const prev = new Array(64).fill(null)
const send = (note, status, velocity) => {
  const key = `${status}:${velocity}`
  if (prev[note] === key) return
  prev[note] = key
  output.sendMessage([status, note, velocity])
}

let offset = 0
let phase = 0

const draw = () => {
  const master = fader.master
  const brightness = 0x90 + scale(master, 6)
  const status = fader.mode < 43 ? brightness : fader.mode < 86 ? PULSE : BLINK
  const hueShift = scale(fader.hue, PALETTE.length - 1)
  const gradient = 1 + scale(fader.gradient, 7)
  const amp = scale(fader.waveAmp, 3)
  const bg = fader.background < 10 ? 0 : fader.background < 64 ? 1 : 2

  const base = Math.floor(offset)
  for (let x = 0; x < 8; x++) {
    const src = base + x
    const bits = strip[src] ?? 0
    const color = PALETTE[(Math.floor(src / gradient) + hueShift) % PALETTE.length]
    const wave = Math.round(amp * Math.sin(phase + x * 0.7))
    for (let y = 0; y < 8; y++) {
      // フォントは 7 行。上端を 1 行空けた位置を基準に、うねり分だけ縦へずらす。
      const row = y - 1 - wave
      const on = row >= 0 && row < 7 && (bits >> row) & 1
      const note = (7 - y) * 8 + x // 画面上からの y を左下原点の note に変換
      if (master === 0) send(note, 0x90, 0)
      else send(note, status, on ? color : bg)
    }
  }
}

const FRAME_MS = 40
const timer = setInterval(() => {
  if (fader.speed === 0) {
    offset = (fader.position / 127) * (span - 1) // 停止中はフェーダー 2 で手動送り
  } else {
    const stepMs = 400 - (fader.speed / 127) * 360
    offset = (offset + FRAME_MS / stepMs) % span
  }
  phase += (fader.waveSpeed / 127) * 0.3
  draw()
}, FRAME_MS)

console.log(`接続: ${output.getPortName(outIndex)} — "${text}" をスクロール中 (Ctrl+C で終了)`)
console.log(`
  フェーダー 1  スクロール速度（左端で停止）
  フェーダー 2  停止中の手動スクロール位置
  フェーダー 3  色相シフト
  フェーダー 4  グラデーションの幅
  フェーダー 5  縦うねりの振幅
  フェーダー 6  縦うねりの速さ
  フェーダー 7  背景の薄明かり
  フェーダー 8  通常 / パルス / 点滅
  フェーダー 9  マスター輝度（左端で全消灯）
`)

const shutdown = () => {
  clearInterval(timer)
  for (let note = 0; note < 64; note++) output.sendMessage([0x90, note, 0])
  input.closePort()
  output.closePort()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
