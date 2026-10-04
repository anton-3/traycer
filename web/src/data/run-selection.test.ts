import { afterEach, expect, it, vi } from 'vitest'
import { publishRun, savedRun, selectionKey } from './run-selection'
const uri = 'wss://maincloud.spacetimedb.com', database = 'traycer-agent-sim'
afterEach(() => vi.unstubAllGlobals())
it('persists the selected run for this database and tells only the configured parent', () => {
  const data = new Map<string,string>(), postMessage = vi.fn()
  vi.stubGlobal('localStorage', { getItem: (key:string) => data.get(key), setItem: (key:string,value:string) => data.set(key,value) })
  const replaceState = vi.fn()
  vi.stubGlobal('location', { href: 'http://localhost:5183/?run=old&traycerParent=http%3A%2F%2Flocalhost%3A8000', search: '?traycerParent=http%3A%2F%2Flocalhost%3A8000' })
  vi.stubGlobal('window', { parent: { postMessage }, history: { state: { page: 1 }, replaceState } })
  publishRun('preview-chosen', uri, database)
  expect(savedRun(uri,database)).toBe('preview-chosen')
  expect(savedRun(uri,'other-database')).toBe('')
  expect(new URL(replaceState.mock.calls[0][2]).searchParams.get('run')).toBe('preview-chosen')
  expect(replaceState.mock.calls[0][0]).toEqual({ page: 1 })
  expect(postMessage).toHaveBeenCalledWith({ type: 'traycer:simulation-run', runId: 'preview-chosen', uri, database }, 'http://localhost:8000')
  publishRun("x' OR 1=1",uri,database)
  expect(data.get(selectionKey(uri,database))).toBe('preview-chosen')
  expect(postMessage).toHaveBeenCalledTimes(1)
})
it('handles unavailable storage and rejects invalid parent addresses', () => {
  const postMessage = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => { throw Error('blocked') }, setItem: () => { throw Error('blocked') } })
  vi.stubGlobal('window', { parent: { postMessage } })
  expect(savedRun(uri,database)).toBe('')
  for (const target of ['', 'javascript:alert(1)', 'http://localhost:8000/path', 'null']) {
    vi.stubGlobal('location', { search: '?traycerParent=' + encodeURIComponent(target) })
    publishRun('chosen',uri,database)
  }
  expect(postMessage).not.toHaveBeenCalled()
})
