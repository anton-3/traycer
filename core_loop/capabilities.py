"""Agent preparation capabilities; no Relay messages or candidate retries."""
import asyncio
import json
import os
import sys
from .records import INGREDIENTS, validate_recommendation, evidence, BASELINE
from .cloud import camera_snapshot
from .recipe_schema import RECOMMENDATION_SCHEMA

INSTRUCTIONS = '''You are Gordon, preparing one complete cafeteria replacement menu from saved waste evidence.
Prioritize raw ingredients the kitchen bought for the highest-waste food. Reuse unserved kitchen ingredients only, NEVER food returned on diners' plates. Ingredient inventory is an explicit planning assumption, not a measurement.
Prefer changing the target dish and retaining other baseline dishes. Provide 1–6 dishes with stable slug IDs (retained dishes keep baseline IDs), full recipe name and displayName <=24 characters, one-line description, tags, positive integer maxGrams ceiling, servings, yieldGrams, ingredient quantities (g/ml/count) and addition boolean, practical steps, originalFoodIds and one primary preferenceKey from those originals. No liking/taste boost. List every additional ingredient explicitly. Quantities and recipe yield must cover proposed portions. Give mappings from EACH baseline ID to candidate IDs that reuse its ingredients. Return JSON only with ingredientAssumptions, reusePolicy, explanation, menu, mappings. Do not claim the menu has already passed testing.'''

async def recommend(context):
    from openai import AsyncOpenAI
    from dotenv import load_dotenv
    from .records import ROOT
    load_dotenv(ROOT / '.env')
    openai_key=os.environ.get('OPENAI_API_KEY')
    router=bool(os.environ.get('OPENROUTER_API_KEY'))
    key=os.environ.get('OPENROUTER_API_KEY') if router else openai_key
    if not key: raise ValueError('Neither existing model credential is configured')
    selected_model=os.environ.get('OPENAI_MODEL','gpt-6-luna') if not router else os.environ['OPENROUTER_MODEL']
    client = AsyncOpenAI(api_key=key,base_url='https://openrouter.ai/api/v1' if router else None,timeout=90,max_retries=0)
    attempt_log=context.pop('_attemptLog',None)
    log_path=None
    if attempt_log:
        from pathlib import Path
        log_path=Path(attempt_log);log_path.parent.mkdir(parents=True,exist_ok=True)
        entries=[json.loads(line) for line in log_path.read_text().splitlines()] if log_path.exists() else []
        requested=sum(entry.get('event')=='request' or 'event' not in entry for entry in entries)
        if requested:
            responses=[entry for entry in entries if entry.get('response')]
            for entry in reversed(responses):
                output=entry['response'].get('output',[])
                calls=[item for item in output if item.get('type')=='function_call' and item.get('name')=='submit_recipe']
                raw=calls[0].get('arguments','') if len(calls)==1 else ''.join(part.get('text','') for item in output if item.get('type')=='message' for part in item.get('content',[]) if part.get('type')=='output_text')
                try:rec=validate_recommendation(json.loads(raw))
                except (ValueError,KeyError,TypeError):continue
                rec['modelUsage']=[saved['response'].get('usage') or {} for saved in responses]
                rec['repairCount']=entry.get('attempt',0)
                return rec
            raise ValueError('Recommendation requests already recorded; resume a saved draft or explicitly authorize a new attempt budget')
    def retain(entry):
        if log_path:
            handle=os.open(log_path,os.O_WRONLY|os.O_CREAT|os.O_APPEND,0o600)
            with os.fdopen(handle,'a') as log:log.write(json.dumps(entry)+'\n')
    inputs = [{'role':'user','content':json.dumps(context)}]
    errors = []; usages = []
    for attempt in range(2):
        print(f'Recommendation formatting attempt {attempt + 1}',file=sys.stderr,flush=True)
        request=dict(model=selected_model,instructions=INSTRUCTIONS,input=inputs,max_output_tokens=6500,store=False)
        if router:
            request.update(tools=[dict(type='function',name='submit_recipe',description='Submit the complete ingredient-based candidate menu.',strict=True,parameters=RECOMMENDATION_SCHEMA)],tool_choice=dict(type='function',name='submit_recipe'),parallel_tool_calls=False)
        else:request['text']={'format':{'type':'json_schema','name':'ingredient_recommendation','strict':True,'schema':RECOMMENDATION_SCHEMA}}
        retain(dict(event='request',attempt=attempt,model=selected_model))
        async with asyncio.timeout(120):
            response=await client.responses.create(**request)
        if log_path:retain(dict(event='response',attempt=attempt,model=selected_model,response=response.model_dump()))
        calls=[item for item in getattr(response,'output',[]) if item.type=='function_call' and item.name=='submit_recipe']
        raw=calls[0].arguments if router and len(calls)==1 else response.output_text

        usages.append(response.usage.model_dump() if response.usage else {})
        try:
            rec = validate_recommendation(json.loads(raw))
            rec['modelUsage'] = usages
            rec['repairCount'] = attempt
            return rec
        except (ValueError, KeyError, TypeError) as e:
            errors.append(str(e));print('Recipe validation: '+str(e),file=sys.stderr,flush=True)
            if attempt: raise ValueError('Invalid output after one repair: '+str(errors))
            inputs.extend([{'role':'assistant','content':raw or 'No usable structured output was returned.'},{'role':'user','content':'Repair formatting/validation ONLY, keeping this same menu and strategy. '+str(e)}])

async def main():
    command = sys.argv[1]
    if command == 'evidence':
        service, obs = await asyncio.to_thread(camera_snapshot)
        import yaml
        from .records import ROOT
        cfg = yaml.safe_load((ROOT / 'vision/config.yaml').read_text())
        weights = cfg['quantity']['full_portion_grams']
        portions = {k: weights.get(k, weights.get(k.replace('_',' '), v)) for k,v in BASELINE.items()}
        print(json.dumps(evidence(obs, service['id'], portions)))
    elif command == 'recommend': print(json.dumps(await recommend(json.load(sys.stdin))))
    else: raise ValueError('Unknown capability')

if __name__ == '__main__': asyncio.run(main())
