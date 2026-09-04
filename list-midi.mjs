import midi from '@julusian/midi'

const input = new midi.Input()
const output = new midi.Output()

const ports = (dev) =>
  Array.from({ length: dev.getPortCount() }, (_, i) => `  [${i}] ${dev.getPortName(i)}`)

console.log('MIDI Input ports:')
console.log(ports(input).join('\n') || '  (なし)')
console.log('\nMIDI Output ports:')
console.log(ports(output).join('\n') || '  (なし)')

input.closePort()
output.closePort()
