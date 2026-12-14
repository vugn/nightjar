import { scenarios } from './scenarios.ts'
import { simulate } from './run.ts'
import { initial, turn } from '../core/intake.ts'
import { createInterface } from 'node:readline/promises'

const target = process.argv[2]
if (target === 'chat') {
  const line = createInterface({ input: process.stdin, output: process.stdout })
  let state = initial()
  try {
    while (state.phase !== 'done') {
      console.log('Nora ›', state.reply)
      state = turn(state, await line.question('You  › '), { callback: true, technician: true })
    }
    console.log('Nora ›', state.reply)
    console.log(state.facts)
  } finally {
    line.close()
  }
} else {
  const list = scenarios.filter((s) => !target || s === target)
  if (!list.length) throw Error('Try chat, ' + scenarios.join(', '))
  for (const name of list) {
    const { ticket, events } = await simulate(name)
    console.log(
      name.padEnd(13),
      ticket.triage.severity,
      ticket.triage.matchedRules.join('+').padEnd(8),
      ticket.state,
      ticket.callback ?? '',
    )
    if (target)
      for (const event of events)
        console.log('  +' + (event.at - ticket.created) + 'ms', event.source, event.text)
  }
}
