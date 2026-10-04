"""One dispatcher for text Responses and Pipecat video calls."""
import asyncio
import json
import logging
import re
import subprocess
from .records import Store, RUNTIME, ROOT, BASELINE, evidence
from .cloud import camera_snapshot, query

LOG = logging.getLogger('traycer.tools')

RULES = '''Use tools for ALL camera, simulation, recipe and numeric claims. Read demo_handoff to retrieve the selected immutable recommendation and its exactly linked completed test; state results using its headline figures as given. Never inherit an older result for a new menu. Tool failures mean data is unavailable: do not invent numbers. A completed test is distinct from the live preview. The test comparison's baseline, repeat and candidate figures are whole-menu leftover grams per tray, not one food's; a single food's figures are in each run's completedReturns. Preparation and provenance questions must be answered accurately from saved timestamps/source metadata. Reuse concerns unserved kitchen ingredients, never returned plate food. Conversation never starts preparation or a measured test. Two actions are allowed. what_if_serving gives an instant scripted estimate for a different serving size: always call it a quick estimate, never a tested result, and quote only the figures it returns. serve_candidate_menu starts the already prepared live preview of the saved menu: call it only when the person asks to serve, start or run the menu, and say the students are now being served.'''

DEFINITIONS = [
 ('demo_handoff', 'Read selected finding, ingredient-based recommendation and its exactly linked completed comparison.', {}),
 ('camera_report', 'Read accepted eligible current Lunch evidence; frozen selected snapshot on cloud failure.', {}),
 ('observation_lookup', 'Read one observation payload and provenance. Supply a saved evidenceId for its exact frozen revision, or an empty evidenceId for the current camera.', {'id':{'type':'string'},'evidenceId':{'type':'string'}}),
 ('shared_record', 'Read immutable finding, recommendation, evidence or test by saved ID.', {'id':{'type':'string'}}),
 ('simulation_report', 'Read a run report; completed-return grams per tray. A preview is separate from the saved test.', {'runId':{'type':'string'}}),
 ('student_quotes', 'Read retained student quotes from the selected completed test.', {}),
]

WHAT_IF = ('what_if_serving', 'Instant scripted estimate of leftovers per tray if one food of the saved menu had a different serving ceiling. Not a measured test.', {'food':{'type':'string','enum':list(BASELINE)},'maxGrams':{'type':'integer'}})
SERVE = ('serve_candidate_menu', 'Start the prepared live preview of the saved menu so simulated students are served it now. Only when the person asks to serve, start or run the menu.', {})
SMALLEST_SERVING = 30

def scripted_estimates(demo_file, food, ceilings):
    """Leftover grams per tray of one food for each serving ceiling, from the scripted engine."""
    raw = subprocess.check_output(['node','--import','tsx','sim/scripts/whatif-core-loop.ts',str(demo_file),food,*map(str,ceilings)], cwd=ROOT, text=True, timeout=40, stderr=subprocess.DEVNULL)
    return json.loads(raw.strip().splitlines()[-1])

def resume_preview():
    from .cli import request
    return request('/preview/resume', {})

def preview_status(run_id):
    import time
    rows = query('traycer-agent-sim', f"SELECT status, lease_until FROM sim_run WHERE run_id = '{run_id}'")
    if not rows: return None
    return rows[0]['status'] if rows[0]['lease_until'] > time.time()*1000 else 'awaiting_worker'

def agent_view(value):
    # Keep the full immutable record in SQLite; conversations need linked facts and quotes.
    if isinstance(value,list):return [agent_view(item) for item in value]
    if not isinstance(value,dict):return value
    result={key:agent_view(item) for key,item in value.items() if key not in ('summaries','observations')}
    if 'summaries' in value:result['retainedVisitCount']=len(value['summaries'])
    if 'observations' in value:
        result['observationReferences']=[{key:o.get(key) for key in ('id','rev','source','ts','reviewed_by')} for o in value['observations']]
    return result

def headline(bundle):
    """The figures a character should say, already worked out, so none is derived mid-sentence."""
    food = bundle['finding']['targetFood']; comparison = bundle['test']['comparison']; baseline, _, candidate = bundle['test']['runs']
    dish = next((d for d in bundle['recommendation']['menu'] if d['preferenceKey'] == food), None)
    per_tray = lambda run, key: round(run['metrics']['completedReturns']['byFood'].get(key, {}).get('waste', 0) / run['metrics']['completedReturns']['trays'], 1)
    result = dict(
        verdict=comparison['verdict'],
        cameraFinding=f"{food}: {bundle['finding']['gramsPerTray']:.1f} g left per tray on the tray camera, the most of any food",
        simulatedWholeMenuLeftoverGramsPerTray=dict(oldMenu=round(comparison['baseline'], 1), newMenu=round(comparison['candidate'], 1),
                                                    reductionPercent=None if comparison['savingsPercent'] is None else round(comparison['savingsPercent'])),
        testCompletedAt=bundle['test'].get('completedAt'),
        note='Camera grams and simulation grams are different measures; never state a change from a camera figure to a simulation figure.')
    if dish:
        result['simulatedTargetFoodLeftoverGramsPerTray'] = dict(food=food, oldMenu=per_tray(baseline, food), newDish=dish['displayName'], newMenu=per_tray(candidate, dish['id']))
        result['servingCeilingGrams'] = dict(oldMenu=BASELINE[food], newMenu=dish['maxGrams'])
    return result

def briefing(bundle):
    """The selected demo in plain words, put in front of the model before it answers.

    Left to decide for itself, the call model sometimes answered "what's your fix for the rice?"
    from its chef persona and improvised a new recipe (Gordon's call 01a10739, 2026-10-04) instead
    of looking the saved one up. With the saved fix already in its instructions there is nothing
    to look up for the core questions; the tools remain for detail.
    """
    figures = headline(bundle); food = bundle['finding']['targetFood']; whole = figures['simulatedWholeMenuLeftoverGramsPerTray']
    dish = next((d for d in bundle['recommendation']['menu'] if d['preferenceKey'] == food), None)
    lines = ['SAVED TRAYCER RESULT. This is the answer to any question about what the cafeteria wastes, the fix, the '
             f'recipe for the {food}, or whether it worked. Answer from it. Never offer a different or new recipe for the '
             'cafeteria unless the person explicitly asks for a new one.',
             f"Finding (tray camera): {figures['cameraFinding']}."]
    if dish:
        target = figures['simulatedTargetFoodLeftoverGramsPerTray']; ceiling = figures['servingCeilingGrams']
        ingredients = ', '.join(f"{i['quantity']:g} {i['unit']} {i['name']}" for i in dish['ingredients'])
        lines += [f"The saved fix, written by Gordon: {dish['name']} (\"{dish['displayName']}\" on the menu). {dish['description']}",
                  f"Serving ceiling {ceiling['newMenu']} g, down from {ceiling['oldMenu']} g. Batch of {dish['servings']} servings: {ingredients}.",
                  'Method: ' + ' '.join(dish['steps']),
                  f"Simulation test of this exact menu, completed {figures['testCompletedAt']}: {food} left per tray went from "
                  f"{target['oldMenu']} g to {target['newMenu']} g."]
    lines.append(f"Whole menu left per tray in that test: {whole['oldMenu']} g on the old menu, {whole['newMenu']} g on the new one"
                 + (f", {whole['reductionPercent']}% less" if whole['reductionPercent'] is not None and whole['reductionPercent'] > 0 else '')
                 + f". Verdict: {figures['verdict']}. The students are simulated; say so. " + figures['note'])
    return '\n'.join(lines)

class Dispatcher:
    def __init__(self, role, store=None, estimates=scripted_estimates, resume=resume_preview, status=preview_status):
        self.role = role; self.store = store or Store(); self.estimates = estimates; self.resume = resume; self.status = status
    def instructions(self):
        """What is added to the character's persona: the rules, and the selected demo when there is one."""
        try: return RULES + '\n\n' + briefing(self.store.demo())
        except Exception: return RULES
    def definitions(self):
        definitions = list(DEFINITIONS)
        if self.role in ('lebron', 'gordon'):
            kind = 'finding' if self.role == 'lebron' else 'recommendation'
            definitions.append(('save_'+kind, f'Save a validated immutable {kind}. Does not test or select it. Payload is JSON.', {'payload':{'type':'string'},'parentId':{'type':'string'},'evidenceId':{'type':'string'}}))
            definitions.append(WHAT_IF)
        if self.role == 'gordon': definitions.append(SERVE)
        return definitions
    def response_tools(self):
        return [dict(type='function',name=name,description=description,parameters=dict(type='object',properties=properties,required=list(properties),additionalProperties=False)) for name,description,properties in self.definitions()]
    async def dispatch(self, name, args):
        # Neither the call log nor the text log showed which tool a character used or why it
        # failed, so "Gordon did not serve the menu" could not be read from agent.log.
        try:
            if name not in {d[0] for d in self.definitions()}: raise ValueError('Tool not permitted for this role')
            result = await asyncio.to_thread(self._dispatch, name, args)
            LOG.info('Tool %s role=%s ok', name, self.role)
            return result
        except Exception as e:
            LOG.warning('Tool %s role=%s failed: %s', name, self.role, str(e)[:300])
            return dict(error=str(e), instruction='Say the requested data is unavailable; do not invent figures.')
    def _dispatch(self, name, args):
        if name == 'demo_handoff':
            bundle = self.store.demo()
            return dict(headline=headline(bundle), **agent_view(bundle))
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
        if name == 'what_if_serving': return self.what_if(args['food'], args['maxGrams'])
        if name == 'serve_candidate_menu':
            bundle = self.store.demo()
            if not bundle['previewRunId']: raise ValueError('No live preview has been prepared for the saved menu')
            try: self.resume()
            except Exception as error:
                # Asked twice: the preview is already being served, which is what the person wants.
                try: running = self.status(bundle['previewRunId']) in ('running', 'draining')
                except Exception: running = False
                if not running:
                    raise ValueError(f'Could not serve the saved menu: {error}. The saved test result is still available') from error
            return dict(serving=True, runId=bundle['previewRunId'], menu=[d['displayName'] for d in bundle['recommendation']['menu']], note='The prepared preview of the saved menu is now running. It is a live preview, separate from the completed test.')
        if name.startswith('save_'):
            kind = name[5:]; p = json.loads(args['payload'])
            return dict(id=self.store.save(kind,p,args['parentId'] or None,args['evidenceId']))
        raise ValueError('Unknown tool')
    def what_if(self, food, grams):
        # The dish as saved, the original serving and the asked-for one go through the same scripted
        # engine, so the three figures are comparable with each other and with nothing else.
        if food not in BASELINE: raise ValueError('Unknown food')
        if type(grams) is not int or not SMALLEST_SERVING <= grams <= BASELINE[food]:
            raise ValueError(f'Serving ceiling must be a whole number of grams from {SMALLEST_SERVING} to {BASELINE[food]}')
        bundle = self.store.demo()
        dish = next((d for d in bundle['recommendation']['menu'] if d['preferenceKey'] == food), None)
        if not dish: raise ValueError('The saved menu has no dish made from '+food)
        # Estimates are deterministic for a saved test, so they are kept on disk: both characters and
        # every restart share them, and a serving that was asked before answers at once.
        cache_file = self.store.directory / 'what-if-estimates.json'
        try: saved = json.loads(cache_file.read_text())
        except (OSError, ValueError): saved = {}
        cache = saved.setdefault(bundle['testId'], {}).setdefault(food, {})
        missing = [g for g in dict.fromkeys((BASELINE[food], dish['maxGrams'], grams)) if str(g) not in cache]
        if missing:
            file = self.store.directory / 'what-if-demo.json'; file.write_text(json.dumps(bundle))
            cache.update({str(g): v for g, v in self.estimates(file, food, missing)['estimates'].items()})
            temp = cache_file.with_suffix('.json.tmp'); temp.write_text(json.dumps(saved)); temp.replace(cache_file)
        figure = lambda g: dict(servingCeilingGrams=g, leftoverGramsPerTray=round(cache[str(g)], 1))
        return dict(kind='scripted quick estimate, not a measured test', dish=dish['displayName'], food=food,
                    originalServing=figure(BASELINE[food]), savedMenu=figure(dish['maxGrams']), whatIf=figure(grams),
                    note='Scripted students, no language model. Compare these three figures only with each other, never with the measured test or the camera.')
    def pipecat_tools(self):
        from pipecat.adapters.schemas.function_schema import FunctionSchema
        async def handler(params):
            result = await self.dispatch(params.function_name, params.arguments)
            await params.result_callback(result)
        return [FunctionSchema(name,description,properties,list(properties),handler=handler) for name,description,properties in self.definitions()]
