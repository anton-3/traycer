import json
import pytest
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from aiohttp.test_utils import TestClient, TestServer
from core_loop.service import application
from core_loop.service import API
from core_loop.records import Store

def preview_row(status='paused', live=True):
    return dict(status=status, active=20, lease_until=time.time()*1000+60000 if live else 0,
                metrics_json=json.dumps({'completedReturns': {'trays': 8}}))

@pytest.mark.asyncio
@pytest.mark.parametrize('status', ['paused', 'awaiting_worker', 'running', 'draining'])
async def test_resume_reuses_live_worker_and_verifies_result(tmp_path, monkeypatch, status):
    api=API(Store(tmp_path)); api.start_preview=Mock()
    api.preview_row=AsyncMock(side_effect=[preview_row(status), preview_row('running')])
    proc=SimpleNamespace(returncode=0, communicate=AsyncMock(return_value=(b'',b'')))
    spawn=AsyncMock(return_value=proc);monkeypatch.setattr('core_loop.service.asyncio.create_subprocess_exec',spawn)
    result=await api.preview_control('preview','resume')
    assert result['status'] in ('running','draining')
    api.start_preview.assert_not_called()
    assert spawn.await_count == (0 if status in ('running','draining') else 1)

@pytest.mark.asyncio
async def test_resume_recovers_expired_worker_despite_stale_marker(tmp_path, monkeypatch):
    api=API(Store(tmp_path));api.store.demo=lambda:{'previewConfiguration': {'menu':[]}}
    (tmp_path/'preview-attached.json').write_text('{}')
    api.start_preview=Mock()
    api.preview_row=AsyncMock(side_effect=[preview_row('awaiting_worker',False),preview_row(),preview_row('running')])
    proc=SimpleNamespace(returncode=0, communicate=AsyncMock(return_value=(b'',b'')))
    monkeypatch.setattr('core_loop.service.asyncio.create_subprocess_exec',AsyncMock(return_value=proc))
    assert (await api.preview_control('preview','resume'))['status']=='running'
    api.start_preview.assert_called_once_with('preview',{'menu':[]})

@pytest.mark.asyncio
async def test_resume_refuses_dead_worker_and_unconfirmed_success(tmp_path, monkeypatch):
    api=API(Store(tmp_path));api.store.demo=lambda:{'previewConfiguration': {}}
    api.processes['preview']=SimpleNamespace(poll=lambda:1);api.start_preview=Mock()
    api.preview_row=AsyncMock(return_value=preview_row('awaiting_worker',False))
    with pytest.raises(ValueError,match='worker exited'):await api.preview_control('preview','resume')
    api.preview_row=AsyncMock(return_value=preview_row())
    proc=SimpleNamespace(returncode=0, communicate=AsyncMock(return_value=(b'',b'')))
    monkeypatch.setattr('core_loop.service.asyncio.create_subprocess_exec',AsyncMock(return_value=proc))
    with pytest.raises(ValueError,match='did not resume'):await api.preview_control('preview','resume')

def test_control_request_preserves_service_error(tmp_path, monkeypatch):
    import io
    import urllib.error
    from core_loop.cli import request
    monkeypatch.setattr('core_loop.cli.RUNTIME',tmp_path)
    (tmp_path/'internal-token').write_text('fixture')
    def fail(*args,**kwargs):
        raise urllib.error.HTTPError('http://localhost',400,'bad request',{},io.BytesIO(b'{"error":"Preview worker attach timed out"}'))
    monkeypatch.setattr('core_loop.cli.urllib.request.urlopen',fail)
    with pytest.raises(ValueError,match='Preview worker attach timed out'):request('/preview/resume',{})
    def unreachable(*args,**kwargs):raise urllib.error.URLError('refused')
    monkeypatch.setattr('core_loop.cli.urllib.request.urlopen',unreachable)
    with pytest.raises(ValueError,match='control service.*unreachable'):request('/preview/resume',{})

@pytest.mark.asyncio
async def test_loopback_api_requires_token_and_job_creation_is_idempotent(tmp_path):
    client=TestClient(TestServer(application(tmp_path)))
    await client.start_server()
    try:
        response=await client.get('/health');assert (await response.json())['ok']
        assert (await client.post('/prepare',json={'key':'fixture'})).status==401
        token=(tmp_path/'internal-token').read_text().strip();headers={'Authorization':'Bearer '+token}
        # Stop spawning coordinator subprocesses: this test isolates job persistence.
        handler=client.server.app.router.routes().__iter__().__next__().handler.__self__
        handler.start_job=lambda jid:None
        first=await (await client.post('/prepare',json={'key':'fixture'},headers=headers)).json()
        second=await (await client.post('/prepare',json={'key':'fixture'},headers=headers)).json();assert first==second
        job=await (await client.get('/jobs/'+first['id'])).json();assert job['status']=='pending'
        response=await client.post('/records/finding',json={'role':'gordon','payload':{}},headers=headers);assert response.status==400
        assert (await client.get('/demo')).status==400
    finally:await client.close()
