import { evaluate, fixtures } from './eval.ts'
const useModel = process.argv.includes('--model')
if (useModel && !process.env.OPENAI_API_KEY)
  throw Error('Set OPENAI_API_KEY locally for paid extraction tests')
async function extractor() {
  const { environment } = await import('../core/env.ts')
  const { classify } = await import('../core/models.ts')
  const env = environment()
  return (text: string, state: Parameters<typeof classify>[2]) =>
    classify(env, text, state, AbortSignal.timeout(8000))
}
const model = useModel ? await extractor() : undefined
console.log(useModel ? 'Responses extraction · synthetic text only' : 'Offline intake · synthetic text only')
const results = []
for (const f of fixtures) {
  const item = await evaluate(f, model)
  if (!item.pass)
    console.log(
      'FAIL',
      item.label,
      item.final,
      item.rule,
      Object.entries(item.checks)
        .filter(([, v]) => !v)
        .map(([k]) => k),
    )
  results.push(item)
}
const n = results.length
const passed = results.filter((r) => r.pass).length
console.log('Scenarios', passed + '/' + n)
for (const key of Object.keys(results[0]!.checks) as (keyof (typeof results)[number]['checks'])[]) {
  const applicable = results.filter((_, i) => key !== 'unit' || !!fixtures[i]?.unit)
  console.log(key, applicable.filter((r) => r.checks[key]).length + '/' + applicable.length)
}
if (passed < n) process.exitCode = 1
