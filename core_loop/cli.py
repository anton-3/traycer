"""Explicit operator lifecycle commands. Starting a demo never starts preparation."""
import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.request
import urllib.error
from pathlib import Path
from .records import ROOT, RUNTIME, Store

def request(path, data=None):
    headers = {}
    if data is not None:
        try: token = (RUNTIME / 'internal-token').read_text().strip()
        except FileNotFoundError:
            raise ValueError('The simulation control service is unavailable; start core_loop.service on the machine running Gordon') from None
        headers = {'Content-Type':'application/json','Authorization':'Bearer '+token}
    req = urllib.request.Request('http://127.0.0.1:8787'+path, data=None if data is None else json.dumps(data).encode(), headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as response: return json.load(response)
    except urllib.error.HTTPError as error:
        try: detail = json.load(error).get('error')
        except (ValueError, AttributeError): detail = None
        raise ValueError(detail or f'Simulation control request failed (HTTP {error.code})') from None
    except (urllib.error.URLError, TimeoutError):
        raise ValueError('The simulation control service at 127.0.0.1:8787 is unreachable; start core_loop.service on the machine running Gordon') from None

def main():
    p=argparse.ArgumentParser();sub=p.add_subparsers(dest='command',required=True)
    prep=sub.add_parser('prepare');prep.add_argument('--key',default='demo-42');prep.add_argument('--run-minutes',type=float,default=15);prep.add_argument('--preparation-minutes',type=float,default=60);prep.add_argument('--fake',action='store_true');prep.add_argument('--evidence-file');prep.add_argument('--recommendation-file')
    job=sub.add_parser('job');job.add_argument('id')
    sub.add_parser('preview');sub.add_parser('resume');sub.add_parser('stop-preview');sub.add_parser('ready')
    start=sub.add_parser('start');start.add_argument('--agents',action='store_true')
    sub.add_parser('stop');supervise=sub.add_parser('supervise');supervise.add_argument('--agents',action='store_true')
    args=p.parse_args()
    if args.command=='prepare':
        options=dict(runMinutes=args.run_minutes,preparationMinutes=args.preparation_minutes,fake=args.fake)
        for key,attr in [('evidenceFile','evidence_file'),('recommendationFile','recommendation_file')]:
            if getattr(args,attr):options[key]=str(Path(getattr(args,attr)).resolve())
        print(json.dumps(request('/prepare',dict(key=args.key,options=options)),indent=2))
    elif args.command=='job':print(json.dumps(request('/jobs/'+args.id),indent=2))
    elif args.command in ('preview','resume','stop-preview'):print(json.dumps(request({'preview':'/preview/prepare','resume':'/preview/resume','stop-preview':'/preview/stop'}[args.command],{})))
    elif args.command=='ready':
        from .supervisor import readiness
        print(json.dumps(readiness(),indent=2))
    elif args.command=='supervise':
        from .supervisor import supervise
        supervise(args.agents)
    elif args.command=='start':
        RUNTIME.mkdir(parents=True,exist_ok=True)
        pid_file=RUNTIME/'supervisor.pid';ready_file=RUNTIME/'supervisor-ready.json'
        if pid_file.exists() and ready_file.exists():
            existing_pid=int(pid_file.read_text());cmdline=Path(f'/proc/{existing_pid}/cmdline')
            if cmdline.exists() and b'core_loop.cli\x00supervise' in cmdline.read_bytes():
                ready=json.loads(ready_file.read_text())
                if args.agents and not ready.get('agents'):raise RuntimeError('Restart with --agents to add optional agents')
                from .supervisor import readiness
                state=readiness()
                if state['shared'] and state['camera'] and state['simulationPort']:
                    print(json.dumps(dict(supervisorPid=existing_pid,reused=True)));return
        log=(RUNTIME/'supervisor.log').open('a')
        proc=subprocess.Popen([sys.executable,'-m','core_loop.cli','supervise',*(['--agents'] if args.agents else [])],cwd=ROOT,stdout=log,stderr=log,start_new_session=True);log.close()
        for _ in range(200):
            if proc.poll() is not None: raise RuntimeError('Supervisor failed; inspect .runtime/core-loop/supervisor.log')
            try:
                ready=RUNTIME/'supervisor-ready.json'
                if ready.is_file() and json.loads(ready.read_text()).get('pid')==proc.pid:break
                time.sleep(.25)
            except Exception:time.sleep(.25)
        print(json.dumps(dict(supervisorPid=proc.pid,log=str(RUNTIME/'supervisor.log'))))
    elif args.command=='stop':
        pid_file=RUNTIME/'supervisor.pid'
        if pid_file.exists():
            pid=int(pid_file.read_text());cmdline=Path(f'/proc/{pid}/cmdline')
            if cmdline.exists() and b'core_loop.cli\x00supervise' in cmdline.read_bytes():
                os.kill(pid,signal.SIGTERM)
                for _ in range(160):
                    if not cmdline.exists() or b'core_loop.cli\x00supervise' not in cmdline.read_bytes():break
                    time.sleep(.25)
                else:raise RuntimeError('Supervisor shutdown timed out; inspect its log')
            else:print('Supervisor is not running')

if __name__=='__main__':main()
