"""Strict provider schema; cross-field menu/quantity validation lives in records.py."""
from .records import BASELINE, INGREDIENTS

def obj(properties):
    return dict(type='object',properties=properties,required=list(properties),additionalProperties=False)
STRING=dict(type='string')
STRINGS=dict(type='array',items=STRING)
NUMBER=dict(type='number')
INTEGER=dict(type='integer')
INGREDIENT=obj(dict(name=STRING,quantity=NUMBER,unit=dict(type='string',enum=['g','ml','count']),addition=dict(type='boolean')))
DISH=obj(dict(id=STRING,name=STRING,displayName=STRING,description=STRING,tags=STRINGS,maxGrams=INTEGER,servings=INTEGER,yieldGrams=NUMBER,ingredients=dict(type='array',items=INGREDIENT),steps=STRINGS,originalFoodIds=dict(type='array',items=dict(type='string',enum=list(BASELINE))),preferenceKey=dict(type='string',enum=list(BASELINE))))
RECOMMENDATION_SCHEMA=obj(dict(ingredientAssumptions=obj({k:STRINGS for k in INGREDIENTS}),reusePolicy=STRING,explanation=STRING,menu=dict(type='array',items=DISH),mappings=obj({k:STRINGS for k in BASELINE})))
