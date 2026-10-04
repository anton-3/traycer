import fcntl
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from .records import ROOT, RUNTIME, Store

def get(url):
    try:
        with urllib.request.urlopen(url,timeout=2) as r:return json.load(r)
    except Exception:return None

def listening(port):
    try:
        with socket.socket() as s:return s.connect_ex(('127.0.0.1',port))==0
    except OSError:return False

def readiness():
    from dotenv import load_dotenv
    load_dotenv(ROOT/'.env')
    result=dict(shared=get('http://127.0.0.1:8787/health'),camera=get('http://127.0.0.1:8000/health'),simulationPort=listening(5183),modelCredential=bool(os.getenv('OPENAI_API_KEY') or os.getenv('OPENROUTER_API_KEY')))
    try:
        bundle=Store().demo();result.update(testId=bundle['testId'],recommendationId=bundle['recommendationId'],previewRunId=bundle['previewRunId'],verdict=bundle['test']['comparison']['verdict'])
        cloud=get('http://127.0.0.1:8787/demo');preview=(cloud or {}).get('preview',{});result['preview']=preview
        result['demoReady']=bool(result['shared'] and result['camera'] and result['simulationPort'] and preview.get('status')=='paused' and preview.get('active',0)>0 and preview.get('metrics',{}).get('completedReturns',{}).get('trays',0)>=8)
    except KeyError:result['demoReady']=False
    return result

def supervise(agents=False):
    from dotenv import load_dotenv
    load_dotenv(ROOT/'.env')
    RUNTIME.mkdir(parents=True,exist_ok=True);lock=(RUNTIME/'supervisor.lock').open('w');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    (RUNTIME/'supervisor.pid').write_text(str(os.getpid()))
    processes=[];closing=False
    def stop(*_):
        nonlocal closing
        closing=True
    signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
    def launch(name,argv,cwd,port=None,health=None,env=None):
        if port and listening(port):
            if health and not get(health):raise RuntimeError(f'{name}: port {port} occupied by unhealthy service')
            print('Reusing '+name,flush=True);return
        log=(RUNTIME/(name+'.log')).open('a');p=subprocess.Popen(argv,cwd=cwd,stdout=log,stderr=log,env=env,start_new_session=True);log.close();processes.append(p)
        for _ in range(160):
            if p.poll() is not None:raise RuntimeError(f'{name} exited; inspect its log')
            if not port or (get(health) if health else listening(port)):return
            time.sleep(.25)
        raise RuntimeError(name+' readiness timeout')
    try:
        launch('shared',[sys.executable,'-m','core_loop.service'],ROOT,8787,'http://127.0.0.1:8787/health')
        launch('vision',[str(ROOT/'vision/.venv/bin/python'),'-m','traycer_vision.server'],ROOT/'vision',8000,'http://127.0.0.1:8000/health',env={**os.environ,'TRAYCER_SPACETIMEDB_URL':'https://maincloud.spacetimedb.com','TRAYCER_SPACETIMEDB_DATABASE':'traycer-camera','TRAYCER_SPACETIMEDB_JOURNAL':'.runtime/observations-cloud.jsonl','TRAYCER_SPACETIMEDB_TOKEN_FILE':'.runtime/spacetimedb_cloud_token'})
        camera=get('http://127.0.0.1:8000/health')
        if camera and camera.get('spacetimedb',{}).get('database')!='traycer-camera':raise RuntimeError('Camera service uses a different database; restart it with Maincloud camera configuration')
        env={**os.environ,'VITE_SPACETIMEDB_URI':'wss://maincloud.spacetimedb.com','VITE_SPACETIMEDB_DATABASE':'traycer-agent-sim'}
        launch('website-simulation',['node',str(ROOT/'web/node_modules/vite/bin/vite.js'),'--host','127.0.0.1'],ROOT/'web',5183,env=env)
        if agents:
            for role in ('lebron','gordon'):launch(role,[sys.executable,'agent.py',role],ROOT)
        try:
            bundle=Store().demo()
            if bundle['previewRunId']:
                from .cli import request
                request('/preview/prepare',{})
        except KeyError:pass
        except Exception as error:print('Preview attachment unavailable; cached candidate remains available: '+str(error),flush=True)
        (RUNTIME/'supervisor-ready.json').write_text(json.dumps(dict(pid=os.getpid(),agents=agents,status=readiness())))
        print(json.dumps(readiness()),flush=True)
        while not closing:
            if any(p.poll() is not None for p in processes):raise RuntimeError('Owned service exited; inspect runtime logs')
            time.sleep(.5)
    finally:
        for p in reversed(processes):
            if p.poll() is None:os.killpg(p.pid,signal.SIGTERM)
        for p in reversed(processes):
            try:p.wait(timeout=25)
            except subprocess.TimeoutExpired:p.kill()
        (RUNTIME/'supervisor.pid').unlink(missing_ok=True)
        (RUNTIME/'supervisor-ready.json').unlink(missing_ok=True)
