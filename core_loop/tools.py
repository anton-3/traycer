"""One dispatcher for text Responses and Pipecat video calls."""
import asyncio
import json
import re
from .records import Store, RUNTIME, evidence
from .cloud import camera_snapshot, query

RULES = '''Use tools for ALL camera, simulation, recipe and numeric claims. Read demo_handoff to retrieve the selected immutable recommendation and its exactly linked completed test. Never inherit an older result for a new menu. Tool failures mean data is unavailable: do not invent numbers. A completed test is distinct from the live preview. Preparation and provenance questions must be answered accurately from saved timestamps/source metadata. Reuse concerns unserved kitchen ingredients, never returned plate food. Conversation does not initiate a paid simulation or preparation.'''

DEFINITIONS = [
 ('demo_handoff', 'Read selected finding, ingredient-based recommendation and its exactly linked completed comparison.', {}),
 ('camera_report', 'Read accepted eligible current Lunch evidence; frozen selected snapshot on cloud failure.', {}),
 ('observation_lookup', 'Read one observation payload and provenance. Supply a saved evidenceId for its exact frozen revision, or an empty evidenceId for the current camera.', {'id':{'type':'string'},'evidenceId':{'type':'string'}}),
 ('shared_record', 'Read immutable finding, recommendation, evidence or test by saved ID.', {'id':{'type':'string'}}),
 ('simulation_report', 'Read a run report; completed-return grams per tray. A preview is separate from the saved test.', {'runId':{'type':'string'}}),
 ('student_quotes', 'Read retained student quotes from the selected completed test.', {}),
]

def agent_view(value):
    # Keep the full immutable record in SQLite; conversations need linked facts and quotes.
    if isinstance(value,list):return [agent_view(item) for item in value]
    if not isinstance(value,dict):return value
    result={key:agent_view(item) for key,item in value.items() if key not in ('summaries','observations')}
    if 'summaries' in value:result['retainedVisitCount']=len(value['summaries'])
    if 'observations' in value:
        result['observationReferences']=[{key:o.get(key) for key in ('id','rev','source','ts','reviewed_by')} for o in value['observations']]
    return result

class Dispatcher:
    def __init__(self, role, store=None):
        self.role = role; self.store = store or Store()
    def definitions(self):
        definitions = list(DEFINITIONS)
        if self.role in ('lebron', 'gordon'):
            kind = 'finding' if self.role == 'lebron' else 'recommendation'
            definitions.append(('save_'+kind, f'Save a validated immutable {kind}. Does not test or select it. Payload is JSON.', {'payload':{'type':'string'},'parentId':{'type':'string'},'evidenceId':{'type':'string'}}))
        return definitions
    def response_tools(self):
        return [dict(type='function',name=name,description=description,parameters=dict(type='object',properties=properties,required=list(properties),additionalProperties=False)) for name,description,properties in self.definitions()]
    async def dispatch(self, name, args):
        try:
            if name not in {d[0] for d in self.definitions()}: raise ValueError('Tool not permitted for this role')
            return await asyncio.to_thread(self._dispatch, name, args)
        except Exception as e:
            return dict(error=str(e), instruction='Say the requested data is unavailable; do not invent figures.')
    def _dispatch(self, name, args):
        if name == 'demo_handoff': return agent_view(self.store.demo())
        if name == 'shared_record':
            rid=args['id'];return dict(id=rid,kind=self.store.kind(rid),parentId=self.store.parent(rid),payload=agent_view(self.store.get(rid)))
        if name in ('camera_report','observation_lookup'):
            if name=='observation_lookup' and args.get('evidenceId'):
                if self.store.kind(args['evidenceId'])!='evidence':raise ValueError('Expected an evidence snapshot')
                return next(o for o in self.store.get(args['evidenceId'])['observations'] if o['id']==args['id'])
            try:
                service, observations = camera_snapshot()
                report = evidence(observations, service['id'])
                report['cached'] = False
            except Exception:
                report = self.store.demo()['cameraReference']; report['cached'] = True
                observations = report['observations']
            if name == 'camera_report': return agent_view(report)
            return next(o for o in observations if o['id'] == args['id'])
        if name == 'student_quotes':
            bundle = self.store.demo()
            return {r['runId']:r['quotes'] for r in bundle['test']['runs']}
        if name == 'simulation_report':
            rid = args['runId']
            if not re.fullmatch('[-a-zA-Z0-9_]{1,80}', rid): raise ValueError('Invalid run ID')
            try:
                for run in self.store.demo()['test']['runs']:
                    if run['runId'] == rid: return agent_view(run)
            except KeyError: pass
            rows = query('traycer-agent-sim', f"SELECT * FROM sim_run WHERE run_id = '{rid}'")
            if not rows: raise KeyError(rid)
            r = rows[0]; m = json.loads(r['metrics_json']); c = m.get('completedReturns')
            return dict(runId=rid,status=r['status'],metrics=m,gramsPerTray=sum(f['waste'] for f in c['byFood'].values())/c['trays'] if c and c['trays'] else None)
        if name.startswith('save_'):
            kind = name[5:]; p = json.loads(args['payload'])
            return dict(id=self.store.save(kind,p,args['parentId'] or None,args['evidenceId']))
        raise ValueError('Unknown tool')
    def pipecat_tools(self):
        from pipecat.adapters.schemas.function_schema import FunctionSchema
        async def handler(params):
            result = await self.dispatch(params.function_name, params.arguments)
            await params.result_callback(result)
        return [FunctionSchema(name,description,properties,list(properties),handler=handler) for name,description,properties in self.definitions()]
