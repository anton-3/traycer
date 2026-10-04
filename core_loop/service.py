"""Loopback-only internal API. Browser reads use the vision proxy."""
import argparse
import asyncio
import hmac
import json
import secrets
import subprocess
import time
from pathlib import Path
from aiohttp import web
from .records import Store, RUNTIME, ROOT

class API:
    def __init__(self, store):
        self.store = store; self.processes = {}; self.jobs = {}; self.preview_lock = asyncio.Lock()
        token_file = store.directory / 'internal-token'
        if not token_file.exists():
            token_file.touch(mode=0o600); token_file.write_text(secrets.token_urlsafe(32))
        self.token = token_file.read_text().strip()
    async def dispatch(self, req):
        try:
            if req.method != 'GET' and not hmac.compare_digest(req.headers.get('Authorization', ''), 'Bearer ' + self.token):
                raise web.HTTPUnauthorized()
            path = req.path; data = await req.json() if req.method != 'GET' else {}
            if path == '/health': result = dict(ok=True, store=str(self.store.path))
            elif path == '/demo':
                result = self.store.demo()
                try:
                    from .cloud import query
                    rid = result.get('previewRunId')
                    if rid:
                        rows = await asyncio.to_thread(query, 'traycer-agent-sim', f"SELECT * FROM sim_run WHERE run_id = '{rid}'")
                        if rows: result['preview'] = dict(status=rows[0]['status'], active=rows[0]['active'], metrics=json.loads(rows[0]['metrics_json']))
                except Exception as e: print('Preview read:', e, flush=True)
            elif path == '/prepare':
                job = self.store.job(data.get('key', 'demo-42'), data.get('options', {})); jid = job['id']
                self.start_job(jid); result = dict(id=jid)
            elif path.startswith('/jobs/'):
                jid = path.split('/')[2]
                if req.method == 'GET': result = self.store.get_job(jid)
                else:
                    job = self.store.get_job(jid); job.update(data); self.store.update_job(job); result = job
            elif path.startswith('/records/'):
                if req.method == 'GET': result = self.store.get(path.split('/')[2])
                else:
                    role = data.get('role'); kind = path.split('/')[2]
                    if kind not in ('finding','recommendation','test','evidence') or {'finding':'lebron','recommendation':'gordon','test':'coordinator','evidence':'coordinator'}.get(kind) != role: raise ValueError('Role cannot write this record')
                    result = dict(id=self.store.save(kind, data['payload'], data.get('parent'), data.get('evidenceId'), data.get('id')))
            elif path == '/select': result = self.store.select(data['testId'], data.get('previewRunId'))
            elif path == '/preview/prepare':
                bundle = self.store.demo(); rid = bundle['previewRunId'] or ('preview-' + bundle['testId'][-24:])
                from .cloud import query
                rows=await asyncio.to_thread(query,'traycer-agent-sim',f"SELECT * FROM sim_run WHERE run_id = '{rid}'")
                if rows and rows[0]['status']=='stopped':
                    base='preview-'+bundle['testId'][-24:]
                    ordinal=int(rid.rsplit('-p',1)[1])+1 if '-p' in rid else 2
                    rid=f'{base}-p{ordinal}'
                self.store.select(bundle['testId'], rid)
                self.start_preview(rid, bundle['previewConfiguration']); result = dict(runId=rid)
            elif path in ('/preview/resume', '/preview/stop'):
                rid = self.store.demo()['previewRunId']
                if not rid: raise ValueError('Prepare preview first')
                result = await self.preview_control(rid, 'resume' if path.endswith('resume') else 'stop')
            else: raise web.HTTPNotFound()
            return web.json_response(result)
        except (ValueError, KeyError) as e: return web.json_response({'error':str(e)}, status=400)
    def start_job(self, jid):
        if jid in self.jobs and self.jobs[jid].poll() is None: return
        log = (self.store.directory / (jid+'.log')).open('a')
        self.jobs[jid] = subprocess.Popen(['node','--import','tsx','sim/scripts/prepare-core-loop.ts',jid], cwd=ROOT, stdout=log, stderr=log)
        log.close()
    def start_preview(self, rid, config):
        if rid in self.processes and self.processes[rid].poll() is None: return
        (self.store.directory / (rid+'-attached.json')).unlink(missing_ok=True)
        file = self.store.directory / (rid+'.json'); file.write_text(json.dumps(config))
        log = (self.store.directory / (rid+'.log')).open('a')
        self.processes[rid] = subprocess.Popen(['node','--import','tsx','sim/scripts/preview-core-loop.ts',rid,str(file)], cwd=ROOT, stdout=log, stderr=log)
        log.close()
    async def preview_control(self, rid, command):
        async with self.preview_lock:
            return await self._preview_control(rid, command)
    async def preview_row(self, rid):
        from .cloud import query
        rows = await asyncio.to_thread(query, 'traycer-agent-sim', f"SELECT * FROM sim_run WHERE run_id = '{rid}'")
        if not rows: raise ValueError('Saved preview is missing; prepare it first')
        return rows[0]
    @staticmethod
    def worker_live(row):
        return row.get('lease_until', 0) > time.time()*1000
    async def _preview_control(self, rid, command):
        if command == 'resume':
            row = await self.preview_row(rid)
            if row['status'] in ('running', 'draining') and self.worker_live(row):
                return dict(runId=rid, command=command, status=row['status'])
            if row['status'] not in ('paused', 'awaiting_worker', 'running', 'draining') or row['active']<1 or json.loads(row['metrics_json']).get('completedReturns',{}).get('trays',0)<8:
                raise ValueError(f"Preview is not ready to resume (status: {row['status']}); prepare it first")
            # A worker can be owned by another service. Trust its live cloud lease,
            # never a stale attachment file, and do not launch a competing worker.
            if not self.worker_live(row):
                self.start_preview(rid, self.store.demo()['previewConfiguration'])
            deadline = time.monotonic()+20
            while not self.worker_live(row):
                proc = self.processes.get(rid)
                if proc is not None and proc.poll() is not None:
                    raise ValueError('Preview worker exited before attaching; inspect its runtime log')
                if time.monotonic()>deadline: raise ValueError('Preview worker attach timed out')
                await asyncio.sleep(.1)
                row = await self.preview_row(rid)
        proc = await asyncio.create_subprocess_exec('node','--import','tsx','sim/src/cli.ts','control',command,'--run',rid,'--uri','wss://maincloud.spacetimedb.com','--database','traycer-agent-sim',cwd=ROOT,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
        out, err = await proc.communicate()
        if proc.returncode: raise ValueError(err.decode())
        if command == 'resume':
            row = await self.preview_row(rid)
            if row['status'] not in ('running', 'draining') or not self.worker_live(row):
                raise ValueError('Preview did not resume with an active worker; try serving again')
            return dict(runId=rid, command=command, status=row['status'])
        return dict(runId=rid, command=command)
    async def cleanup(self, app):
        for proc in [*self.jobs.values(), *self.processes.values()]:
            if proc.poll() is None: proc.terminate()
        await asyncio.to_thread(self.wait_processes)
    def wait_processes(self):
        for proc in [*self.jobs.values(), *self.processes.values()]:
            try: proc.wait(timeout=20)
            except subprocess.TimeoutExpired: proc.kill()

def application(directory=RUNTIME):
    api = API(Store(directory)); app = web.Application(client_max_size=8*1024*1024)
    app.router.add_route('*','/{path:.*}',api.dispatch); app.on_cleanup.append(api.cleanup); return app

if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('--port', type=int, default=8787); args = parser.parse_args()
    web.run_app(application(), host='127.0.0.1', port=args.port)
