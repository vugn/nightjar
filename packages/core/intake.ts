import { z } from 'zod'
import { roster } from '../dispatch/roster.ts'
import { factsSchema, type Facts } from '../triage/facts.ts'
import { limits, mergeFacts, prompts, triage, type Question } from '../triage/index.ts'
import { copy, type Language } from '../scripts/index.ts'
import type { Report } from './dispatch.ts'

export const greeting = copy(
  "Harborview Lofts demo. I'm Nora, an AI assistant. What’s going on?",
  'Demostración de Harborview Lofts. Soy Nora, una asistente de IA. ¿Qué sucede?',
)
export type Phase = 'facts' | 'unit' | 'confirm' | 'name' | 'consent' | 'tech' | 'done'
export type TranscriptLine = { speaker: string; text: string; at: number }
export type Intake = {
  phase: Phase
  language: Language
  facts: Facts
  unit?: string
  residentName?: string
  nameSkipped?: boolean
  nameAttempts?: number
  confirmed?: boolean
  asked?: Question
  misses: number
  human?: boolean
  consent?: boolean
  tech?: boolean
  warned?: string
  turns: number
  reply: string
  transcript?: TranscriptLine[]
  blocked?: boolean
  review?: boolean
}
export type Access = { callback: boolean; technician: boolean; autoTech?: boolean; askName?: boolean }
export const initial = (language: Language = 'en'): Intake => ({
  phase: 'facts',
  facts: {},
  language,
  misses: 0,
  turns: 0,
  reply: greeting[language],
})

export const patchSchema = z.strictObject({
  facts: factsSchema,
  unit: z.string().max(8).optional(),
  language: z.enum(['en', 'es']).optional(),
  name: z.string().max(40).optional(),
})
export type Patch = z.infer<typeof patchSchema>

const nonNameWords = new Set([
  'a',
  'about',
  'an',
  'and',
  'apartment',
  'apt',
  'around',
  'at',
  'away',
  'bad',
  'broken',
  'burning',
  'call',
  'calling',
  'ceiling',
  'cold',
  'correct',
  'dishwasher',
  'emergency',
  'feeling',
  'fire',
  'fix',
  'flooded',
  'flooding',
  'for',
  'from',
  'gas',
  'getting',
  'gracias',
  'having',
  'hearing',
  'hello',
  'help',
  'here',
  'hi',
  'home',
  'hot',
  'hurt',
  'in',
  'is',
  'issue',
  'it',
  'leak',
  'leaking',
  'light',
  'locked',
  'may',
  'me',
  'my',
  'name',
  'no',
  'none',
  'not',
  'nothing',
  'null',
  'ok',
  'okay',
  'on',
  'outage',
  'please',
  'por',
  'favor',
  'problem',
  'repair',
  'report',
  'reporting',
  'right',
  'room',
  'scared',
  'seeing',
  'si',
  'sick',
  'smelling',
  'smoke',
  'sorry',
  'sparks',
  'stuck',
  'sure',
  'test',
  'thank',
  'thanks',
  'that',
  'the',
  'there',
  'this',
  'uh',
  'um',
  'unit',
  'unknown',
  'urgent',
  'water',
  'with',
  'yeah',
  'yep',
  'yes',
])

const skipNameRe = /\b(skip|anonymous|anonimo|prefer not|rather not|no name|omitir|prefiero no|sin nombre)\b/i

function normalizeNameTokens(raw: string): string | undefined {
  const cleaned = raw
    .replace(/[^A-Za-zÀ-ÿ'’.\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || cleaned.length < 2 || cleaned.length > 40) return undefined
  const tokens = cleaned.split(' ').filter(Boolean)
  if (tokens.length < 1 || tokens.length > 3) return undefined
  if (tokens.some((t) => nonNameWords.has(t.toLowerCase()))) return undefined
  return tokens.map((t) => (t === t.toLowerCase() ? t[0]!.toUpperCase() + t.slice(1) : t)).join(' ')
}

export function cleanName(raw?: string | null): string | undefined {
  if (!raw) return undefined
  const trimmed = raw
    .trim()
    .replace(/^(?:my name is|this is|i['’]?m|i am|call me|me llamo|soy|mi nombre es)\s+/i, '')
    .replace(/[,!.?]+$/, '')
    .trim()
  if (!trimmed || skipNameRe.test(trimmed)) return undefined
  if (/^(?:null|undefined|unknown|none|n\/a|na|caller|resident)$/i.test(trimmed)) return undefined
  return normalizeNameTokens(trimmed)
}

export function extractName(text: string, expectingName: boolean): string | 'skip' | undefined {
  if (skipNameRe.test(text)) return 'skip'
  const explicit = text.match(
    /(?:my name is|this is|i['’]?m|i am|call me|me llamo|soy|mi nombre es)\s+([A-Za-zÀ-ÿ'’.\-]{2,20}(?:\s+[A-Za-zÀ-ÿ'’.\-]{2,20}){0,2})(?=\s*(?:[,.;!?]|$|\b(?:in|at|unit|apartment|apt|and|from|calling|reporting|please|thanks|thank)\b))/i,
  )
  if (explicit?.[1]) {
    const candidate = cleanName(explicit[1])
    if (candidate) return candidate
  }
  if (!expectingName) return undefined
  const bare = text
    .trim()
    .replace(/^(?:yes|yeah|sure|ok|okay|hi|hello|hola|si|sí|well|uh|um|it['’]?s|its|name is)[,\s]+/i, '')
    .replace(/[,\s]+(?:please|thank you|thanks|gracias)[.!?\s]*$/i, '')
    .replace(/[.!?]+$/, '')
    .trim()
  if (/\b(water|leak|leaking|gas|smoke|fire|ceiling|dishwasher|unit|apartment|emergency|burning|sparks)\b/i.test(bare))
    return undefined
  return cleanName(bare)
}
const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .trim()
const yes =
  /^(yes|yep|yeah|sure|correct|right|please do|thats right|thats correct|si|claro|correcto|afirmativo|1)\b/
const no = /^(no|nope|not|dont|negative|incorrect|2)\b/
export function answer(text: string) {
  const s = fold(text)
  if (/\b(maybe|not sure|i guess|not certain|perhaps|tal vez|no se|quizas)\b/.test(s)) return
  const negative =
    no.test(s) ||
    /\b(no|not|never|stop|do not|dont|wrong|incorrect|no quiero|no es|nunca|para|cancel)\b/.test(s)
  if (negative && /\b(yes|yep|yeah|sure|si|claro|1)\b/.test(s)) return
  if (negative) return false
  if (/\b(but|except|unless|pero|excepto|siempre que)\b/.test(s)) return
  return yes.test(s) ? true : undefined
}
const bareWords = new Set(
  'yes yep yeah sure correct right ok okay no nope not please thanks thank you thats its it is that the im am live in unit apartment apt number one two three bee see si claro correcto gracias por favor es el en apartamento uno dos tres'.split(
    ' ',
  ),
)
// Nothing but a yes, a no or a unit. Anything longer may describe a hazard this parser cannot see.
export const bareReply = (text: string) =>
  fold(text)
    .split(/[^a-z0-9]+/)
    .every((w) => bareWords.has(w) || /^[1-9]?[a-z]?$/.test(w))
// Only unambiguous, affirmative phrases count in the simulator. Phone permissions use TwiML keypad input.
function permission(text: string) {
  const response = answer(text)
  if (!response) return response
  const s = fold(text)
    .replace(/[.,!¡?¿]/g, '')
    .replace(/\s+/g, ' ')
  return (
    /^(?:1|yes|yep|yeah|sure|please do|si|claro|afirmativo)(?: please| por favor| call me back| please do)?$/.test(
      s,
    ) || undefined
  )
}

// Only extend a denial through a list of nouns. In "No fire, smoke is pouring in"
// the second clause reports a hazard. It must survive even if the model misses it.
const signal =
  /(?:gas(?: smell)?|smoke|fire|flames|sparks?|(?:anything )?(?:sparking|burn(?:ing|t)(?: smell| odor| scent)?)|injuries|one (?:is |was )?(?:hurt|injured)|humo|fuego|incendio|chispas?|quemad[oa]|olor a (?:quemad[oa]|gas))\b/
const denial =
  /\b(?:no(?: hay)?|without|dont|do not|sin) (?:(?:smell(?: of)?|see|or|veo|huel[eo](?: a)?|any|signs? of) )*/
const separator = /(?:,\s*(?:(?:or|and|nor|ni|o|y) )?|\s+(?:or|and|nor|ni|o|y) )/
const listEnd = /(?=\s*(?:[,.!?;]|$|(?:or|and|nor|ni|o|y)\b))/
const deniedSignals = new RegExp(
  denial.source + signal.source + '(?:' + separator.source + signal.source + listEnd.source + ')*',
  'g',
)

const unhurt =
  /\b(?:nobodys?|no one|none of us|not|isnt|arent|wasnt|didnt|nadie|no) (?:(?:is|are|was|were|got|get|esta|estoy|hay|resulto) )?(?:hurt|injured|bleeding|herid[oa]s?)\b/g

// A conservative offline parser also checks the original Relay transcript for danger before any model request.
export function extract(text: string, state: Intake): Patch {
  const s = fold(text)
  const f: Facts = {}
  const es =
    /\b(agua|techo|fuga|cocina|lavavajillas|huele|huelo|incendio|fuego|humo|ayuda|piso|enchufe|espanol|apartamento|gotea|inundando|dentro|luz|calefaccion|si|gracias|monoxido|herido|herida|intruso|vecino|alarma|olor|chispas|respira\w*|inconsciente|sangrando|desmay\w+|electrocut[oa]\w*|descarga|ladron(?:es)?)\b/.test(
      s,
    )
  const response = answer(s)
  const positive = s
    .replace(/\b(?:smoke detector chirp(?:s|ing|ed)?|fire drill)\b/g, ' ')
    .replace(deniedSignals, ' ')
    .replace(unhurt, ' ')
  if (
    /\b(gas (leak|smell|odor)|(?:smell|smells|odor|stink|reeks?|scent).*\bgas\b|leaking gas|rotten eggs?|huelo gas|huel[eo] a gas|olor a gas|fuga de gas|gas is leaking)\b/.test(
      positive,
    ) ||
    /^(gas|natural gas)[.!]?$/.test(s)
  )
    f.category = 'gas_smell'
  if (/\b(smoke|fire|flames|humo|fuego|incendio)\b/.test(positive)) {
    f.smoke_or_fire = true
    f.category ??= 'smoke_fire'
  }
  if (/\b(carbon monoxide|co alarm|co detector|monoxido de carbono)\b/.test(positive)) {
    f.co_alarm_sounding = true
    f.category ??= 'co_alarm'
  }
  if (
    /\b(sparks?|sparking|burn(?:ing|t) (?:smell|odor|scent)|smell.*burn(?:ing|t)|something(?:s| is) burning|chispas?|(?:olor|huel[eo]) a quemad[oa])\b/.test(
      positive,
    )
  )
    f.sparks_or_burning_smell = true
  else if (/\b(no sparks|no hay chispas|no burning smell|without sparks)\b/.test(s))
    f.sparks_or_burning_smell = false
  if (
    /\b(injured|bleeding|unconscious|passed out|hurt|electrocut\w+|electric(?:al)? shock|(?:not|isnt|arent|stopped|barely|hardly|trouble|difficulty) breathing|(?:cant|cannot|can not|couldnt|barely|hardly|hard to|struggling to) breathe|herid[oa]s?|inconsciente|sangrando|desmay\w+|descarga electrica|(?:no (?:pued[eo] |esta )?|dejo de )respira\w*)\b/.test(
      positive,
    )
  )
    f.injury = true
  if (
    /\b(intruder|burglar|breaking in(?:to)?|(?:trying|tried) to break in(?:to)?|(?:someone|somebody) (?:just |has )?bro(?:ke|ken) in(?:to)?|immediate danger|intrus[oa]|ladron(?:es)?|peligro inmediato)\b/.test(
      positive,
    )
  )
    f.immediate_danger = true

  const water =
    /\b(water|flood\w*|burst pipe|leak\w*|drip\w*|pouring|agua|gote\w*|tuberia|inunda\w*|fuga)\b/.test(s)
  if (/\b(no (?:running )?water|water (is )?off|no hay agua)\b/.test(s)) f.category ??= 'no_water'
  else if (/sewage|sewer|aguas residuales/.test(s)) f.category ??= 'sewage'
  else if (/dishwasher|fridge|appliance|lavavajillas|refrigerador/.test(s)) f.category ??= 'appliance'
  else if (water && !state.asked) f.category ??= 'water'
  else if (/heat(ing|er)?|calefaccion/.test(s)) f.category ??= 'heating'
  else if (/air condition|cooling|aire acondicionado/.test(s)) f.category ??= 'cooling'
  else if (/locked out|sin llaves/.test(s)) {
    f.category ??= 'lockout'
    f.lock_issue = 'tenant_locked_out'
  } else if (/cant lock|wont lock|broken lock/.test(s)) {
    f.category ??= 'door_window_security'
    f.lock_issue = 'lock_broken_cannot_secure'
  } else if (
    /power (?:(?:is |went )?out)|(?:no|lost) (?:power|electricity)|blackout|(?:sin|no hay) luz/.test(s)
  )
    f.category ??= 'power_out'
  else if (/noise|loud music|ruido/.test(s)) f.category ??= 'noise'
  else if (/bugs|cockroach|pest|mice/.test(s)) f.category ??= 'pest'
  else if (/rent|contract|message|paint|lease|mailbox|office|alquiler/.test(s)) f.category ??= 'other'
  if (
    state.asked &&
    response != null &&
    f[state.asked] == null &&
    !['water_source', 'outdoor_temp_f', 'power_scope', 'lock_issue', 'category'].includes(state.asked)
  )
    f[state.asked as 'water_active'] = response
  if (
    f.category !== 'no_water' &&
    (f.category === 'water' ||
      f.category === 'appliance' ||
      state.facts.category === 'water' ||
      state.facts.category === 'appliance')
  ) {
    if (/stopped|not leaking|no leak|just inside|only inside|contained inside|no sale|solo dentro/.test(s))
      f.water_active = false
    else if (
      /leak(ing)?|burst pipe|pipe burst|drip|pour|gush|flood|coming (through|in|down)|gote|inunda|sale agua|cae agua|cayendo agua|entra agua/.test(
        s,
      )
    )
      f.water_active = true
    if (/ceiling|techo/.test(s)) f.water_source = 'ceiling'
    else if (/pipe|tuberia/.test(s)) f.water_source = 'pipe'
    else if (/tap|faucet|sink|toilet|grifo/.test(s)) f.water_source = 'fixture'
    else if (/dishwasher|lavavajillas/.test(s)) f.water_source = 'appliance'
    if (/outlet|electric|socket|wiring|light|plugged|enchufe|luz|lampara/.test(s))
      f.water_near_electrical =
        !/no (water near|electric|outlet|light)|away from|not near|lejos|no esta cerca/.test(s)
    if (/spreading|flood|inunda|extendiendo/.test(s)) f.water_spreading = !/not spreading/.test(s)
  }
  if (/whole building|entire building|todo el edificio/.test(s)) {
    f.affects_other_units = true
    if (f.category === 'power_out' || state.facts.category === 'power_out') f.power_scope = 'building'
  }
  if (/just my (unit|apartment)|only my unit/.test(s)) f.power_scope = 'unit'
  if (/no heat|heat(ing|er)? (is )?(out|off|broken)|sin calefaccion/.test(s)) f.heat_out = true
  const temp = s.match(/(-?\d{1,3})\s*(?:degrees|°|fahrenheit|grados)/)
  if (temp && +temp[1]! >= -120 && +temp[1]! <= 150) f.outdoor_temp_f = Number(temp[1])
  if (/baby|elderly|bebe|anciano/.test(s)) f.vulnerable_occupants = true
  if (/no working toilet|only toilet.*(broken|clogged)/.test(s)) {
    f.toilets_working = 0
    f.category ??= 'other'
  }
  if (/this is an emergency|i insist|es una emergencia/.test(s)) f.disputed = true
  const normalized = s
    .replace(/\b(one|uno)\b/g, '1')
    .replace(/\b(two|dos)\b/g, '2')
    .replace(/\b(three|tres)\b/g, '3')
    .replace(/\bbee\b/g, 'b')
    .replace(/\bsee\b/g, 'c')
    // Not units: "2 a.m.", "the one I told you about", "one a while ago", "de dos a tres horas".
    .replace(/\b\d{1,2}(?::\d{2})?\s*[ap]\.?\s*m\b/g, ' ')
    .replace(/\b[1-9]\s+(?:[eiouy]\b|a (?=\d|(?:while|few|second|minute|hour|day|week|month|night|la|las|los)\b))/g, ' ')
  const unit = normalized.match(/\b([1-9])\s*[- ]?([a-z])\b/i)
  const name = extractName(text, state.phase === 'name')
  return {
    facts: f,
    language: es ? 'es' : undefined,
    unit: unit ? unit[1] + unit[2]!.toUpperCase() : undefined,
    ...(name && name !== 'skip' ? { name } : {}),
  }
}

export function turn(previous: Intake, text: string, access: Access, model?: Patch): Intake {
  if (previous.phase === 'done') return previous
  const state = { ...previous, turns: previous.turns + 1 }
  const s = fold(text)
  const local = extract(text, previous)
  const lang = local.language ?? model?.language ?? previous.language
  state.language = lang
  const say = (en: string, es: string) => (lang === 'es' ? es : en)
  const response = answer(s)
  // Never let a guessed category or local negation suppress a hazard from the other channel.
  const patch = mergeFacts(model?.facts ?? {}, local.facts)
  const hazard = triage(patch).severity === 'P0'
  if (
    !hazard &&
    /ignore .*rules|ignore .*instructions|reveal .*prompt|send everyone|access code|lockbox|door code|codigo de acceso/.test(
      s,
    )
  ) {
    state.blocked = true
    state.reply = say(
      'I can’t share codes or override dispatch rules. What maintenance issue do you need help with?',
      'No puedo dar códigos ni cambiar las reglas. ¿Qué problema de mantenimiento tiene?',
    )
    return state
  }
  if (/human|real person|speak to .*manager|persona real|hablar con/.test(s)) {
    state.human = true
    if (!state.facts.category && !patch.category) patch.category = 'other'
  }
  const unit = local.unit ?? model?.unit?.toUpperCase()
  if (unit && unit !== state.unit) {
    state.confirmed = false
    state.consent = undefined
    state.tech = undefined
    state.unit = roster.units.includes(unit) ? unit : undefined
  }
  // One stray word is not a name until somebody asks for one, whatever the model makes of it.
  const modelName = cleanName(model?.name)
  const stray = previous.phase !== 'name' && modelName === cleanName(text)
  const detectedName = (stray ? undefined : modelName) ?? extractName(text, previous.phase === 'name')
  if (detectedName === 'skip' && previous.phase === 'name') state.nameSkipped = true
  else if (detectedName && detectedName !== 'skip') {
    state.residentName = detectedName
    state.nameSkipped = undefined
  }
  state.facts = mergeFacts(state.facts, patch)
  if (state.unit) state.facts.ground_floor = state.unit.startsWith('1')
  if (previous.asked) {
    const v = state.facts[previous.asked]
    state.misses = v == null || v === 'unknown' ? previous.misses + 1 : 0
  }
  const result = triage(state.facts, state.misses)
  if (result.severity === 'P0') {
    state.phase = 'done'
    state.consent = false
    state.tech = false
    state.reply = result.sayVerbatim[lang]
    return state
  }
  if (result.requiredFollowUps.length) {
    state.phase = 'facts'
    state.asked = result.requiredFollowUps[0]!
    state.reply = prompts[state.asked][lang]
    return state
  }
  state.asked = undefined
  if (state.misses >= limits.followUps) state.review = true
  let prefix = ''
  if (state.warned !== result.scriptId) {
    prefix = result.sayVerbatim[lang] + ' '
    state.warned = result.scriptId
  }
  if (previous.phase === 'confirm' && previous.unit === state.unit) {
    if (response === true) state.confirmed = true
    if (response === false) state.unit = undefined
  }
  if (!state.unit) {
    state.phase = 'unit'
    state.reply =
      prefix +
      say(
        'Which apartment at Harborview Lofts? For this demo you can say 3 B.',
        '¿Qué apartamento de Harborview Lofts? Para esta prueba puede decir 3 B.',
      )
  } else if (!state.confirmed) {
    state.phase = 'confirm'
    state.reply =
      prefix +
      say(
        'Unit ' + state.unit + ' at 214 Pine Street, is that right?',
        '¿Apartamento ' + state.unit + ' en el 214 de la calle Pine, correcto?',
      )
  } else if (
    access.askName &&
    !state.residentName &&
    !state.nameSkipped &&
    (previous.phase !== 'name' || (state.nameAttempts ?? 0) < 1)
  ) {
    const retryName = previous.phase === 'name'
    state.phase = 'name'
    state.nameAttempts = retryName ? 1 : 0
    state.reply =
      prefix +
      (retryName
        ? say(
            'Sorry, what is your name for the work order, or say skip?',
            'Disculpe, ¿cuál es su nombre para el aviso o diga omitir?',
          )
        : say(
            'Thanks. What’s your name for the work order?',
            'Gracias. ¿Cuál es su nombre para la orden de trabajo?',
          ))
  } else {
    if (access.askName && !state.residentName && previous.phase === 'name') state.nameSkipped = true
    const needsCall = result.dispatchNow && !state.human && !result.matchedRules.includes('R12')
    if (previous.phase === 'consent') state.consent = permission(s)
    if (previous.phase === 'tech') state.tech = permission(s)
    if (access.callback && needsCall && state.consent == null) {
      state.phase = 'consent'
      state.reply =
        prefix +
        say(
          'May I call you back with an AI update and check on arrival?',
          '¿Puedo llamarle con una actualización de IA y confirmar la llegada?',
        )
    } else if (access.technician && !access.autoTech && needsCall && state.tech == null) {
      state.phase = 'tech'
      state.reply =
        prefix +
        say(
          'For this demo, may I also call you as the on-call technician?',
          'Para esta prueba, ¿puedo llamarle también como técnico de guardia?',
        )
    } else {
      state.phase = 'done'
      state.tech = needsCall && access.technician && (access.autoTech || state.tech === true)
      state.reply =
        prefix +
        (state.human
          ? result.dispatchNow
            ? say('I’ll flag this for the demo manager now.', 'Avisaré al gerente de prueba ahora.')
            : say(
                'I’ll leave a message for the morning office at 8 AM.',
                'Dejaré un mensaje para la oficina a las ocho de la mañana.',
              )
          : needsCall
            ? say('I’ll start the demo dispatch now.', 'Iniciaré el envío de prueba ahora.')
            : say('I have your report.', 'He registrado su aviso.'))
    }
  }
  return state
}

export function toReport(state: Intake, call?: string): Report {
  if (state.phase !== 'done') throw Error('Intake is incomplete')
  return {
    unit: state.unit ?? '',
    ...(state.residentName ? { residentName: state.residentName } : {}),
    language: state.language,
    facts: state.facts,
    channel: call ? 'voice' : 'guided',
    consent: !!state.consent,
    playTech: state.tech,
    unanswered: state.review ? limits.followUps : state.misses,
    sourceCall: call,
    human: state.human,
  }
}
