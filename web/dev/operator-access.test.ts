import { createServer } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { operatorAccess, OPERATOR_PATH } from './operator-access'

const servers: ReturnType<typeof createServer>[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))) })
async function setup() {
  const grants: string[] = []
  const uri = 'wss://maincloud.spacetimedb.com', database = 'traycer-agent-sim'
  const middleware = operatorAccess(uri, database, async identity => { grants.push(identity) })
  const server = createServer((req, res) => { void middleware(req, res, () => { res.statusCode = 404; res.end() }) })
  servers.push(server)
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const address = server.address() as {port:number}
  const origin = `http://127.0.0.1:${address.port}`
  const identity = 'c200' + 'a'.repeat(60)
  const post = (fields = {}, requestOrigin = origin) => fetch(origin + OPERATOR_PATH, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: requestOrigin },
    body: JSON.stringify({ identity, uri, database, ...fields }),
  })
  return { grants, identity, post }
}
describe('local browser operator access', () => {
  it('grants the browser on its configured Maincloud endpoint', async () => {
    const {post, grants, identity} = await setup()
    expect((await post()).status).toBe(200)
    expect(grants).toEqual([identity])
  })
  it('rejects foreign origins, endpoint changes, and invalid identities before granting', async () => {
    const {post, grants} = await setup()
    expect((await post({}, 'https://foreign.example')).status).toBe(403)
    expect((await post({uri:'ws://127.0.0.1:3100'})).status).toBe(400)
    expect((await post({identity:'invalid'})).status).toBe(400)
    expect(grants).toEqual([])
  })
})
