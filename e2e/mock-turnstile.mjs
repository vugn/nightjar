const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  if (String(input) === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
    const body = String(init?.body ?? '')
    if (body !== 'secret=local&response=local-proof') {
      throw new Error('Unexpected Turnstile payload: ' + body)
    }
    return Response.json({ success: true, hostname: '127.0.0.1', action: 'call' })
  }
  return realFetch(input, init)
}
