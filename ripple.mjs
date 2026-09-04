import midi from '@julusian/midi'

// APC mini mk2 の 8x8 パッドは note 0-63、左下が 0。画面座標 (x, y) からは note = (7 - y) * 8 + x。
// LED 制御は Control ポート宛（Notes 宛では点灯しない）。
// Note On のチャンネルが表示モードを決める:
//   ch1-7 (0x90-0x96) = 輝度 10%〜100% / ch8-11 = パルス / ch12-16 = 点滅
// ベロシティが色番号（Launchpad 互換のパレット）。
const PALETTE = [5, 9, 13, 21, 37, 45, 49, 53] // 赤 橙 黄 緑 水 青 紫 桃
const PULSE = 0x99
const BLINK = 0x9d

// フェーダーは Control ポートの CC 48-55（8本）と CC 56（マスター）。
const FADER = {
  speed: 48, // 波の広がる速さ
  width: 49, // 波の輪の太さ
  decay: 50, // 波の寿命（右ほど長く残る）
  bounce: 51, // 壁での反射の強さ（左端で反射なし）
  hue: 52, // 色相シフト
  rings: 53, // 1 タップで出る輪の数
  background: 54, // 消灯部分をうっすら光らせる
  mode: 55, // 通常 / パルス / 点滅
  master: 56, // マスター輝度（0 で全消灯）
}

const findPort = (dev, name) =>
  Array.from({ length: dev.getPortCount() }, (_, i) => i).find((i) =>
    dev.getPortName(i).includes(name)
  )

const output = new midi.Output()
const outIndex = findPort(output, 'APC mini mk2 Control')
if (outIndex === undefined) {
  console.error('APC mini mk2 の Control ポートが見つかりません')
  process.exit(1)
}
output.openPort(outIndex)

// パッドの Note On が Control / Notes のどちらに来るかは環境で変わるので、開けた入力は全部聞く。
// 両方から同じタップが届く場合に備えて、直後の同一 note は spawn 側で無視する。
const inputs = ['APC mini mk2 Control', 'APC mini mk2 Notes']
  .map((name) => {
    const dev = new midi.Input()
    const index = findPort(dev, name)
    if (index === undefined) return null
    dev.openPort(index)
    return dev
  })
  .filter(Boolean)
if (inputs.length === 0) {
  console.error('APC mini mk2 の入力ポートが見つかりません')
  process.exit(1)
}

// フェーダーは物理位置を読めないので、初期値は無難なところに置く
const fader = { speed: 64, width: 64, decay: 64, bounce: 96, hue: 0, rings: 0, background: 0, mode: 0, master: 127 }
const byCc = Object.fromEntries(Object.entries(FADER).map(([k, cc]) => [cc, k]))

const scale = (value, max) => Math.min(max, Math.floor((value / 127) * (max + 1)))

// 壁で跳ね返る波は「鏡像の音源」で表現する。盤面は -0.5〜7.5 なので、
// 左右の壁を挟んだ鏡像は 16k + p（偶数回反射）と 16k - 1 - p（奇数回反射）に並ぶ。
const mirrors = (p) => {
  const list = []
  for (let k = -1; k <= 1; k++) {
    list.push({ v: p + 16 * k, bounces: Math.abs(2 * k) })
    list.push({ v: -1 - p + 16 * k, bounces: Math.abs(2 * k - 1) })
  }
  return list
}

const ripples = []
let tapCount = 0
const lastTap = new Array(64).fill(0)

const spawn = (note) => {
  const now = Date.now()
  if (now - lastTap[note] < 40) return // 2 ポートから同じタップが二重に届くのを弾く
  lastTap[note] = now
  const x = note % 8
  const y = 7 - Math.floor(note / 8) // note は左下原点、描画は上原点
  const sources = []
  for (const mx of mirrors(x)) {
    for (const my of mirrors(y)) {
      sources.push({ x: mx.v, y: my.v, bounces: mx.bounces + my.bounces })
    }
  }
  ripples.push({ t0: now, color: tapCount++, sources })
  if (ripples.length > 12) ripples.shift() // 押しっぱなしでも重くならないように
}

for (const input of inputs) {
  input.on('message', (_dt, [status, data1, data2]) => {
    const type = status & 0xf0
    if (type === 0xb0) {
      const key = byCc[data1]
      if (key) fader[key] = data2
      return
    }
    // Note On（ベロシティ 0 は Note Off 扱い）。パッドは note 0-63、それ以外のボタンは無視。
    if (type === 0x90 && data2 > 0 && data1 < 64) spawn(data1)
  })
}

// 送信量を抑えるため、前フレームと違うパッドだけ送る
const prev = new Array(64).fill(null)
const send = (note, status, velocity) => {
  const key = `${status}:${velocity}`
  if (prev[note] === key) return
  prev[note] = key
  output.sendMessage([status, note, velocity])
}

const level = new Float32Array(64)
const tint = new Int8Array(64)
const best = new Float32Array(64)

const draw = () => {
  const master = fader.master
  const brightness = 0x90 + scale(master, 6)
  const status = fader.mode < 43 ? brightness : fader.mode < 86 ? PULSE : BLINK
  const hueShift = scale(fader.hue, PALETTE.length - 1)
  const bg = fader.background < 10 ? 0 : fader.background < 64 ? 1 : 2

  const speed = 2 + (fader.speed / 127) * 12 // パッド/秒
  const width = 0.35 + (fader.width / 127) * 1.5
  const life = 1.2 + (fader.decay / 127) * 5 // 秒
  const gain = (fader.bounce / 127) * 0.95 // 1 回反射するごとに掛かる減衰
  const rings = 1 + scale(fader.rings, 3)
  const wavelength = width * 2.2

  level.fill(0)
  best.fill(0)
  tint.fill(0)

  const now = Date.now()
  for (let i = ripples.length - 1; i >= 0; i--) {
    const rip = ripples[i]
    const age = (now - rip.t0) / 1000
    if (age > life) {
      ripples.splice(i, 1)
      continue
    }
    const env = 1 - age / life
    const front = age * speed
    const color = PALETTE[(rip.color + hueShift) % PALETTE.length]
    for (const src of rip.sources) {
      const bounceAmp = gain ** src.bounces
      if (bounceAmp < 0.02) continue // 反射しすぎて見えない鏡像は捨てる
      // 盤面中心までの距離で当たり判定を粗く先読みし、まだ届かない/通り過ぎた鏡像を飛ばす
      const cx = src.x - 3.5
      const cy = src.y - 3.5
      const center = Math.hypot(cx, cy)
      if (center - front > width + 5.5 || front - (rings - 1) * wavelength - center > width + 5.5) continue
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const d = Math.hypot(x - src.x, y - src.y)
          let amp = 0
          for (let r = 0; r < rings; r++) {
            const radius = front - r * wavelength
            if (radius < 0) break
            const edge = Math.abs(d - radius)
            if (edge >= width) continue
            // 輪の断面は三角形。広がるほど薄く、後ろの輪ほど弱く。
            amp += (1 - edge / width) / ((1 + r) * (1 + radius * 0.18))
          }
          if (amp <= 0) continue
          const v = amp * env * bounceAmp
          const idx = y * 8 + x
          level[idx] += v // 波どうしは足し合わせて干渉させる
          if (v > best[idx]) {
            best[idx] = v
            tint[idx] = color
          }
        }
      }
    }
  }

  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const idx = y * 8 + x
      const note = (7 - y) * 8 + x
      if (master === 0) {
        send(note, 0x90, 0)
        continue
      }
      const v = Math.min(1, level[idx])
      if (v < 0.12) send(note, status, bg)
      // 強さを輝度チャンネル（ch1-7）に割り当てる。パルス/点滅時は色だけ出す。
      else if (status === PULSE || status === BLINK) send(note, status, tint[idx])
      else send(note, 0x90 + Math.min(6, Math.floor(v * 7)), tint[idx])
    }
  }
}

const timer = setInterval(draw, 40)

console.log(`接続: ${output.getPortName(outIndex)} — パッドをタップすると波紋が広がって壁で跳ね返ります (Ctrl+C で終了)`)
console.log(`
  フェーダー 1  波の速さ
  フェーダー 2  波の輪の太さ
  フェーダー 3  波の寿命
  フェーダー 4  壁での反射の強さ（左端で反射なし）
  フェーダー 5  色相シフト
  フェーダー 6  1 タップで出る輪の数
  フェーダー 7  背景の薄明かり
  フェーダー 8  通常 / パルス / 点滅
  フェーダー 9  マスター輝度（左端で全消灯）
`)

const shutdown = () => {
  clearInterval(timer)
  for (let note = 0; note < 64; note++) output.sendMessage([0x90, note, 0])
  for (const input of inputs) input.closePort()
  output.closePort()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
