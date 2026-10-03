import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { IncomingMessage, ServerResponse } from 'node:http'

const exec = promisify(execFile)
export const OPERATOR_PATH = '/__traycer/operator'
export type Grant = (identity: string) => Promise<void>

export function operatorAccess(uri: string, database: string, grant: Grant = async identity => {
  await exec('spacetime', ['call', database, 'grant_operator', JSON.stringify(identity),
    '--server', uri.replace(/^ws:/, 'http:').replace(/^wss:/, 'https:'), '--no-config'], { timeout: 15000 })
}) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url !== OPERATOR_PATH) return next()
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    const reply = (status: number, value: object) => { res.statusCode = status; res.end(JSON.stringify(value)) }
    const host = req.headers.host
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')
    let hostname = ''
    try { hostname = new URL(`http://${host}`).hostname } catch { /* reject invalid host */ }
    if (!local || !['localhost', '127.0.0.1', '[::1]'].includes(hostname) || req.headers.origin !== `http://${host}`)
      return reply(403, { error: 'Automatic access requires a browser on the local dev server.' })
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')
      return reply(400, { error: 'Expected a JSON POST.' })
    try {
      let body = ''
      for await (const chunk of req) {
        body += chunk.toString()
        if (body.length > 1024) return reply(413, { error: 'Request too large.' })
      }
      const input = JSON.parse(body)
      if (typeof input.identity !== 'string' || !/^[a-fA-F0-9]{64}$/.test(input.identity) || input.uri !== uri || input.database !== database)
        return reply(400, { error: 'Browser identity or database endpoint does not match this dev server.' })
      await grant(input.identity)
      reply(200, { granted: true })
    } catch {
      reply(502, { error: 'Automatic access failed. Check spacetime login and database operator permissions, or use the manual grant command.' })
    }
  }
}
