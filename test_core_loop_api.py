import json
import pytest
from aiohttp.test_utils import TestClient, TestServer
from core_loop.service import application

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
