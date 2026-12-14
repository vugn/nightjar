import type { Calls, Call } from './calls.ts'
import { voice, goodbye, english, type Inbound } from './inbound.ts'
import { initial } from './intake.ts'
import { updateText } from './dispatch.ts'
import { handoff } from './brief.ts'
import { describeIssue } from '../triage/facts.ts'
import { roster } from '../dispatch/roster.ts'
import { Conflict } from '../dispatch/state.ts'
import { voiceOrigin } from './env.ts'
import { sayOptions } from './tts.ts'

const openJob = (state: string) => state === 'EN_ROUTE' || state === 'ARRIVAL_CHECK'

// These roles are test perspectives in one private session. They grant no access to another property or phone.
export async function routeCall(inbound: Inbound, c: Call): Promise<string> {
  const calls = inbound.calls
  const role = (await calls.identity(c.sid))?.role
  if (!role || role === 'report') return inbound.connect(c)
  const s = calls.store
  const cases = (await s.tickets(c.scope)).filter((t) => t.channel === 'voice')
  const t =
    role === 'technician'
      ? cases.find((x) => openJob(x.state) && x.assignee === 'jordan')
      : role === 'manager'
        ? cases.find(
            (x) =>
              x.state === 'MANAGER_HANDLING' && (x.managerReview?.vendor || x.managerReview?.retryMinutes),
          )
        : cases[0]
  async function show(text: string, question = false, es = false) {
    await s.updateCallDesk(
      c.sid,
      t?.id ?? null,
      (role === 'manager' && t?.managerReview?.token) || c.token,
      { ...initial(es ? 'es' : 'en'), phase: 'done', reply: text },
    )
    if (!question) return goodbye(text, es ? 'es' : 'en')
    const r = voice()
    r.gather({
      input: ['dtmf'],
      numDigits: 1,
      timeout: 8,
      actionOnEmptyResult: true,
      action: voiceOrigin(calls.env) + '/voice/desk/' + role,
      method: 'POST',
    }).say(es ? sayOptions('es') : english, text)
    return r.toString()
  }
  if (role === 'manager') {
    const brief = handoff(cases)
    const review = t?.managerReview
    const options = review
      ? ' ' +
        review.summary +
        (review.vendor
          ? ' Press one to request ' + review.vendor + ' at a simulated after-hours rate.'
          : '') +
        (review.retryMinutes ? ' Press two to retry the team in ' + review.retryMinutes + ' minutes.' : '') +
        ' Hang up to leave this with the manager.'
      : ''
    return show(
      "I'm Nora, the Harborview Lofts AI demo assistant. Morning brief. " +
        brief.summary +
        ' ' +
        brief.lines.slice(0, 3).join(' ') +
        (brief.lines.length > 3 ? ' Open the ticket log for the full list.' : '') +
        options,
      !!review,
    )
  }
  if (!t)
    return show(
      role === 'technician' ? 'No open job for Jordan in this demo.' : 'No report found on this demo line.',
    )
  if (role === 'technician') {
    return show(
      "Hi Jordan. I'm Nora, the AI demo assistant. " +
        describeIssue(t.triage.inputs) +
        ' at ' +
        roster.address +
        ', unit ' +
        t.unit +
        '. Press one to mark your arrival, two to give up the job, or hang up for no change.',
      true,
    )
  }
  const es = t.language === 'es'
  if (t.triage.severity === 'P0') return show(t.triage.sayVerbatim[t.language], false, es)
  const status = openJob(t.state)
    ? updateText(t, s.clock())
    : t.state === 'DEFERRED_TO_MORNING'
      ? es
        ? 'En espera hasta las ocho de la mañana.'
        : 'In the morning queue for 8 AM.'
      : t.state === 'ARRIVED'
        ? es
          ? 'El técnico ha llegado.'
          : 'Arrival confirmed.'
        : t.state === 'MANAGER_HANDLING'
          ? es
            ? 'El gerente de prueba está a cargo.'
            : 'The demo manager is handling the report.'
          : es
            ? 'No hay una hora confirmada de llegada.'
            : 'No confirmed arrival time.'
  const text = es
    ? 'Soy Nora, asistente de IA de prueba. Aviso ' +
      t.ref +
      '. ' +
      status +
      ' Marque 9 para desactivar las llamadas.'
    : "I'm Nora, the AI demo assistant. Ticket " +
      t.ref +
      '. ' +
      status +
      ' Press nine to turn off return calls.'
  return show(text, true, es)
}

export async function handleMenu(calls: Calls, c: Call, page: string, digit?: string) {
  const role = (await calls.identity(c.sid))?.role
  if (c.provider !== 'desk' || c.ended || !c.ticket) return goodbye()
  const t = await calls.store.ticket(c.scope, c.ticket)
  const confirm = async (action: string, prompt: string) => {
    await calls.store.updateCallStatus(c.sid, 'confirm-' + action)
    const r = voice()
    r.gather({
      input: ['dtmf'],
      numDigits: 1,
      timeout: 8,
      actionOnEmptyResult: true,
      action: voiceOrigin(calls.env) + '/voice/desk/' + action,
      method: 'POST',
    }).say(english, prompt)
    return r.toString()
  }
  if (role === 'manager') {
    const review = t.managerReview
    if (!review || review.token !== c.token || t.state !== 'MANAGER_HANDLING')
      return goodbye('This review has closed.')
    if (page === 'manager') {
      if (digit === '1' && review.vendor)
        return confirm('vendor', 'Press one to confirm the simulated vendor. Hang up for no change.')
      if (digit === '2' && review.retryMinutes)
        return confirm('retry', 'Press one to confirm the new search. Hang up for no change.')
    }
    if (digit !== '1' || (page !== 'vendor' && page !== 'retry') || c.status !== 'confirm-' + page)
      return goodbye()
    try {
      await calls.desk.manage(c.scope, t.id, c.token, page === 'vendor' ? 'VENDOR' : 'RETRY')
      return goodbye(page === 'vendor' ? 'Simulated vendor approved.' : 'New search scheduled.')
    } catch (err) {
      if (err instanceof Conflict) return goodbye('That option is no longer available.')
      throw err
    }
  }
  if (role === 'resident' && page === 'resident' && digit === '9') {
    await calls.mute(c.scope)
    return goodbye(t.language === 'es' ? 'Llamadas desactivadas.' : 'Return calls are off.', t.language)
  }
  if (role !== 'technician' || !openJob(t.state) || t.assignee !== 'jordan') return goodbye()
  if (page === 'technician' && digit === '2') {
    return confirm('withdraw', 'Press one to confirm giving up this job. Hang up to keep it.')
  }
  if (digit !== '1') return goodbye()
  if (page === 'withdraw' && c.status === 'confirm-withdraw') {
    await calls.desk.action(c.scope, t.id, 'withdraw')
    return goodbye('Job released. Starting a new search.')
  }
  if (page === 'technician') {
    await calls.desk.action(c.scope, t.id, 'arrived')
    return goodbye('Arrival confirmed. Thank you.')
  }
  return goodbye()
}
