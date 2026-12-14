import { execFileSync } from 'node:child_process'
import { createServer } from 'node:https'
import { request } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export type UpstreamTarget = string | { web: string; voice: string }

export async function localTLS(target: UpstreamTarget) {
  const temp = mkdtempSync(join(tmpdir(), 'nightjar-tls-'))
  const key = join(temp, 'key.pem'),
    cert = join(temp, 'cert.pem')
  const proxy = createServer()
  function close() {
    proxy.closeAllConnections()
    proxy.close()
    rmSync(temp, { recursive: true, force: true })
  }
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-keyout',
        key,
        '-out',
        cert,
        '-days',
        '1',
        '-nodes',
        '-subj',
        '/CN=localhost',
      ],
      { stdio: 'ignore' },
    )
    proxy.setSecureContext({ key: readFileSync(key), cert: readFileSync(cert) })
    proxy.on('request', (req, res) => {
      const url = req.url ?? '/'
      const upstream = typeof target === 'string' ? target : url.startsWith('/voice/') ? target.voice : target.web
      const next = request(upstream + url, { method: req.method, headers: req.headers }, (reply) => {
        res.writeHead(reply.statusCode!, reply.headers)
        reply.pipe(res)
      })
      next.on('error', () => res.destroy())
      res.on('close', () => next.destroy())
      req.pipe(next)
    })
    proxy.listen(0, '127.0.0.1')
    await once(proxy, 'listening')
    const address = proxy.address()
    if (!address || typeof address === 'string') throw Error('No local test port')
    return { close, url: 'https://127.0.0.1:' + address.port }
  } catch (error) {
    close()
    throw error
  }
}
