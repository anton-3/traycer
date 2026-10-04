import asyncio
import copy
import tempfile
from pathlib import Path
import pytest
from core_loop.records import Store, evidence, BASELINE, INGREDIENTS, comparison, validate_recommendation, simulation_menu
from core_loop.tools import Dispatcher

def recipe():
    menu=[]
    for k,v in BASELINE.items():
        menu.append(dict(id=k,name=k,displayName=k,description='Smaller '+k,tags=[],maxGrams=v,servings=40,yieldGrams=v*40,ingredients=[dict(name=INGREDIENTS[k][0],quantity=v*40,unit='g',addition=False)],steps=['Prepare unserved ingredients and portion at service.'],originalFoodIds=[k],preferenceKey=k))
    return dict(ingredientAssumptions=INGREDIENTS,reusePolicy='Only unserved kitchen ingredients, never plate returns.',explanation='Portion to appetite.',menu=menu,mappings={k:[k] for k in BASELINE})
def run(waste,status='stopped',count=40):
    return dict(runId='run',status=status,metrics=dict(entered=count,exited=count,completedReturns=dict(trays=count,byFood={'pizza':dict(waste=waste)})))

def test_evidence_denominators_aliases_and_frozen_sources():
    obs=[dict(id='bagel',service_id=1,status='accepted',foods=[dict(display='bagel',est_mass_g=100)]),dict(id='empty',service_id=1,status='accepted',foods=[]),dict(id='mixed',service_id=1,status='accepted',foods=[dict(display='hotdog',est_mass_g=70),dict(display='pizza',est_mass_g=80),dict(display='bagel',est_mass_g=100)]),dict(id='pending',service_id=1,status='pending',foods=[])]
    e=evidence(obs,1);assert e['counts']['eligible']==2;assert e['gramsPerTray']==75;assert e['totals']['hot_dog']['gramsPerTray']==35
    with tempfile.TemporaryDirectory() as d:
        store=Store(d);eid=store.save('evidence',e);obs[2]['foods'][0]['est_mass_g']=0;assert store.get(eid)['totals']['hot_dog']['grams']==70

def test_comparison_noise_negative_zero_and_incomplete():
    assert comparison([run(4000),run(4200),run(3000)])['verdict']=='reduction observed'
    assert comparison([run(4000),run(4200),run(3900)])['verdict']=='inconclusive'
    assert comparison([run(4000),run(4000),run(4500)])['savingsPercent']==-12.5
    assert comparison([run(0),run(0),run(0)])['savingsPercent'] is None
    with pytest.raises(ValueError): comparison([run(4000),run(4000),run(2000,'paused',20)])

def test_validation_rejects_yield_mapping_label_and_unmarked_additions():
    validate_recommendation(recipe())
    for field,value in [('yieldGrams',1),('displayName','a'*25),('preferenceKey','bagels')]:
        r=recipe();r['menu'][0][field]=value
        with pytest.raises(ValueError): validate_recommendation(r)
    r=recipe();del r['menu'][0]['ingredients'][0]['addition']
    with pytest.raises(ValueError): validate_recommendation(r)

@pytest.mark.asyncio
async def test_restart_links_immutable_versions_and_same_call_text_dispatcher():
    with tempfile.TemporaryDirectory() as d:
        store=Store(d);e=evidence([dict(id='a',service_id=1,status='accepted',foods=[dict(display='pizza',est_mass_g=100)])],1);eid=store.save('evidence',e)
        fid=store.save('finding',dict(evidenceId=eid,targetFood='pizza',gramsPerTray=100),evidence_id=eid)
        rec=recipe();rid=store.save('recommendation',rec,fid,eid)
        runs=[run(4000),run(4200),run(3000)]
        payload=dict(runs=runs,comparison=comparison(runs),configurations=dict(candidate=dict(menu=simulation_menu(rec))))
        tid=store.save('test',payload,rid,eid);store.select(tid,'preview')
        restarted=Store(d);assert restarted.demo()['recommendationId']==rid
        for role in ['lebron','gordon']:
            dispatcher=Dispatcher(role,restarted);assert (await dispatcher.dispatch('demo_handoff',{}))['testId']==tid
            assert [t.name for t in dispatcher.pipecat_tools()]==[t['name'] for t in dispatcher.response_tools()]
            assert 'save_test' not in [t['name'] for t in dispatcher.response_tools()]
            assert (await dispatcher.dispatch('observation_lookup',{'id':'a','evidenceId':eid}))['foods'][0]['est_mass_g']==100
        assert restarted.job('idempotent')['id']==store.job('idempotent')['id']
        changed=recipe();changed['explanation']='New strategy';newid=store.save('recommendation',changed,fid,eid);assert newid!=rid;assert restarted.demo()['recommendationId']!=newid
        with pytest.raises(ValueError):store.save('recommendation',changed,fid,eid,record_id=rid)
        with pytest.raises(ValueError,match='older candidate run'):store.save('test',payload,newid,eid)
        new_payload=copy.deepcopy(payload);new_payload['runs'][2]['runId']='new-candidate'
        new_test=store.save('test',new_payload,newid,eid);store.select(new_test)
        assert store.demo()['previewRunId'] is None
        store.select(new_test,'new-preview');store.select(new_test)
        assert store.demo()['previewRunId']=='new-preview'

@pytest.mark.asyncio
async def test_recommendation_repairs_format_once_without_second_search(monkeypatch):
    from types import SimpleNamespace
    from core_loop.capabilities import recommend
    attempts=[]
    class Responses:
        async def create(self,**kwargs):
            attempts.append(kwargs)
            payload=recipe()
            if len(attempts)==1:payload['menu'][0]['displayName']='Too long '*5
            return SimpleNamespace(output_text=__import__('json').dumps(payload),usage=None)
    monkeypatch.setenv('OPENAI_API_KEY','fixture-not-a-real-key')
    monkeypatch.setenv('OPENROUTER_API_KEY','')
    monkeypatch.setattr('openai.AsyncOpenAI',lambda **kwargs:SimpleNamespace(responses=Responses()))
    result=await recommend({'finding':'fixture'});assert result['repairCount']==1;assert len(attempts)==2
    assert attempts[0]['text']['format']['type']=='json_schema'
    assert 'same menu' in attempts[1]['input'][-1]['content']
    attempts.clear()
    class Invalid:
        async def create(self,**kwargs):
            attempts.append(kwargs);return SimpleNamespace(output_text='{}',usage=None)
    monkeypatch.setattr('openai.AsyncOpenAI',lambda **kwargs:SimpleNamespace(responses=Invalid()))
    with pytest.raises(ValueError):await recommend({'finding':'fixture'})
    assert len(attempts)==2

@pytest.mark.asyncio
async def test_router_recipe_uses_forced_structured_function(monkeypatch):
    from types import SimpleNamespace
    from core_loop.capabilities import recommend
    monkeypatch.setenv('OPENAI_API_KEY','')
    monkeypatch.setenv('OPENROUTER_API_KEY','fixture-not-real');monkeypatch.setenv('OPENROUTER_MODEL','fixture/model')
    received=[]
    class Responses:
        async def create(self,**kwargs):
            received.append(kwargs)
            return SimpleNamespace(output_text='',output=[SimpleNamespace(type='function_call',name='submit_recipe',arguments=__import__('json').dumps(recipe()))],usage=None)
    monkeypatch.setattr('openai.AsyncOpenAI',lambda **kwargs:SimpleNamespace(responses=Responses()))
    assert (await recommend({'finding':'fixture'}))['repairCount']==0
    assert received[0]['tools'][0]['strict'];assert received[0]['tool_choice']['name']=='submit_recipe'

@pytest.mark.asyncio
async def test_restart_does_not_repeat_logged_paid_recipe_request(monkeypatch,tmp_path):
    from core_loop.capabilities import recommend
    path=tmp_path/'attempts.jsonl'
    path.write_text('{"event":"request","attempt":0,"model":"fixture/model"}\n')
    monkeypatch.setenv('OPENROUTER_API_KEY','fixture-not-real');monkeypatch.setenv('OPENROUTER_MODEL','fixture/model')
    with pytest.raises(ValueError,match='already recorded'):
        await recommend({'_attemptLog':str(path),'finding':'fixture'})

@pytest.mark.asyncio
async def test_restart_recovers_valid_logged_recipe_without_model_call(monkeypatch,tmp_path):
    import json
    from core_loop.capabilities import recommend
    path=tmp_path/'attempts.jsonl'
    response={'output':[{'type':'function_call','name':'submit_recipe','arguments':json.dumps(recipe())}],'usage':{'total_tokens':10}}
    path.write_text(json.dumps({'event':'request','attempt':0})+'\n'+json.dumps({'event':'response','attempt':0,'response':response})+'\n')
    monkeypatch.setenv('OPENROUTER_API_KEY','fixture-not-real');monkeypatch.setenv('OPENROUTER_MODEL','fixture/model')
    result=await recommend({'_attemptLog':str(path),'finding':'fixture'})
    assert result['menu']==recipe()['menu'];assert result['modelUsage']==[{'total_tokens':10}]

def test_agent_handoff_bounds_histories_and_keeps_exact_metrics_and_provenance():
    from core_loop.tools import agent_view
    source={'testId':'exact-test','test':{'runs':[{'metrics':{'tokens':10},'quotes':[{'text':'saved quote'}],'summaries':[{'student':{'memory':['large history']}}]}]},'cameraReference':{'capturedAt':'saved-time','observations':[{'id':'o','rev':2,'source':'synthetic','ts':'capture-time','reviewed_by':'system','foods':[]}],'counts':{'eligible':1}}}
    view=agent_view(source)
    assert view['testId']=='exact-test' and view['test']['runs'][0]['metrics']=={'tokens':10}
    assert view['test']['runs'][0]['retainedVisitCount']==1
    assert view['cameraReference']['observationReferences'][0]['source']=='synthetic'
    assert source['test']['runs'][0]['summaries'] and source['cameraReference']['observations']
