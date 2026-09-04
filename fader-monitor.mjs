import midi from '@julusian/midi'

const seen = new Map()
const ports = []

for (const name of ['Control', 'Notes']) {
  const input = new midi.Input()
  const i = Array.from({ length: input.getPortCount() }, (_, n) => n).find((n) =>
    input.getPortName(n).includes(name)
  )
  if (i === undefined) continue
  input.openPort(i)
  input.ignoreTypes(false, true, true)
  input.on('message', (_dt, [status, data1, data2]) => {
    const key = `${name} status=0x${status.toString(16)} data1=${data1}`
    const range = seen.get(key) ?? { min: data2, max: data2, count: 0 }
    seen.set(key, {
      min: Math.min(range.min, data2),
      max: Math.max(range.max, data2),
      count: range.count + 1,
    })
  })
  ports.push(input)
}

setTimeout(() => {
  console.log('--- 受信したメッセージ ---')
  for (const [key, { min, max, count }] of [...seen].sort())
    console.log(`${key}  値 ${min}-${max}  (${count}回)`)
  if (!seen.size) console.log('(何も受信しませんでした)')
  ports.forEach((p) => p.closePort())
  process.exit(0)
}, 12000)
