import midi from '@julusian/midi'

const open = (name) => {
  const out = new midi.Output()
  const i = Array.from({ length: out.getPortCount() }, (_, n) => n).find((n) =>
    out.getPortName(n).includes(name)
  )
  if (i === undefined) throw new Error(`ポートが見つかりません: ${name}`)
  out.openPort(i)
  return out
}

const notes = open('Notes')
const control = open('Control')

const fill = (out, status, velocity) => {
  for (let note = 0; note < 64; note++) out.sendMessage([status, note, velocity])
}

const steps = [
  ['Notes  ch1  (0x90)', () => fill(notes, 0x90, 3)],
  ['Notes  ch7  (0x96)', () => fill(notes, 0x96, 3)],
  ['Control ch1 (0x90)', () => fill(control, 0x90, 3)],
  ['Control ch7 (0x96)', () => fill(control, 0x96, 3)],
]

let i = 0
const tick = () => {
  // 前のステップを消灯してから次を点灯する
  fill(notes, 0x90, 0)
  fill(notes, 0x96, 0)
  fill(control, 0x90, 0)
  fill(control, 0x96, 0)
  if (i >= steps.length) {
    console.log('\n終了。光ったステップ番号を教えてください。')
    notes.closePort()
    control.closePort()
    process.exit(0)
  }
  const [label, run] = steps[i]
  console.log(`[${i + 1}] ${label} を全パッドに送信`)
  run()
  i++
  setTimeout(tick, 2500)
}
tick()
