import {describe,it,expect} from 'vitest'
import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {CHARACTERS,DEFAULT_APPEARANCE} from '../../../packages/sim-core/src/characters'
import {HATS,SHIRTS,resolveAppearance} from './wardrobe'
import {createHatGeometry} from '../scene/clothing'

describe('wardrobe assets',()=>{
  it('resolves all thirteen character outfits and the general student default',()=>{
    for(const character of CHARACTERS){expect(SHIRTS[character.appearance.shirt!]).toBeDefined();expect(HATS[character.appearance.hat!]).toBeDefined()}
    expect(resolveAppearance()).toEqual(DEFAULT_APPEARANCE)
    expect(resolveAppearance({shirt:'unknown',hat:'unknown'})).toEqual(DEFAULT_APPEARANCE)
    expect(resolveAppearance({hat:null}).hat).toBeNull()
    expect(resolveAppearance({shirt:'constructor',hat:'toString'})).toEqual(DEFAULT_APPEARANCE)
  })
  it('retains the lower hem and provides permanent supplied logo assets',()=>{
    for(const shirt of Object.values(SHIRTS)){
      expect(shirt.hemY).toBe(-.174)
      if(shirt.graphic?.kind==='image')expect(existsSync(resolve('public',shirt.graphic.url.slice(1)))).toBe(true)
    }
    expect(SHIRTS.camo.pattern?.colors).toHaveLength(4)
    expect(HATS['michigan-snapback'].graphic?.kind).toBe('polygon')
  })
  it('builds valid snapback and helmet geometry with normals and texture coordinates',()=>{
    for(const hat of Object.values(HATS)){
      const geometry=createHatGeometry(hat);geometry.computeBoundingBox()
      expect(geometry.attributes.position.count).toBeGreaterThan(0)
      expect(geometry.attributes.uv.count).toBe(geometry.attributes.position.count)
      expect(geometry.attributes.normal.count).toBe(geometry.attributes.position.count)
      expect(geometry.boundingBox!.max.y).toBeGreaterThan(.2)
      expect(geometry.boundingBox!.min.z).toBeLessThan(0)
      geometry.dispose()
    }
  })
})
