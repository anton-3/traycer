const validId = (id: unknown): id is string => typeof id === 'string' && /^[-a-zA-Z0-9_]{1,80}$/.test(id)
export const selectionKey = (uri: string, database: string) => `traycer:selected-run:${uri}:${database}`
export function savedRun(uri: string, database: string): string {
  try { const id = localStorage.getItem(selectionKey(uri, database)); return validId(id) ? id : '' } catch { return '' }
}
export function publishRun(id: string, uri: string, database: string) {
  if (!validId(id)) return
  try { localStorage.setItem(selectionKey(uri, database), id) } catch { /* in-memory selection still works */ }
  try {
    const url = new URL(location.href)
    url.searchParams.set('run', id)
    window.history.replaceState(window.history.state, '', url.href)
  } catch { /* remembered selection still works without history access */ }
  if (window.parent === window) return
  const target = new URLSearchParams(location.search).get('traycerParent')
  if (!target) return
  try {
    const origin = new URL(target).origin
    if (!['http:', 'https:'].includes(new URL(origin).protocol) || origin !== target) return
    window.parent.postMessage({ type: 'traycer:simulation-run', runId: id, uri, database }, origin)
  } catch { /* no trusted parent address */ }
}
