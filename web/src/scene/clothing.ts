import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { draw } from '../../../packages/sim-core/src/config'
import type { FabricPattern, HatDefinition, ShirtDefinition, ShirtGraphic } from '../config/wardrobe'

function graphicTexture(graphic?:ShirtGraphic):THREE.Texture {
  if(graphic?.kind==='image'){
    const texture=new THREE.TextureLoader().load(graphic.url)
    texture.colorSpace=THREE.SRGBColorSpace
    return texture
  }
  const canvas=document.createElement('canvas');canvas.width=canvas.height=512
  if(graphic?.kind==='polygon'){
    const ctx=canvas.getContext('2d')!;ctx.fillStyle=graphic.color;ctx.beginPath()
    graphic.points.forEach(([x,y],i)=>{if(i===0)ctx.moveTo(x*512,(1-y)*512);else ctx.lineTo(x*512,(1-y)*512)})
    ctx.closePath();ctx.fill()
  }
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace
  return texture
}
function fabricTexture(pattern?:FabricPattern):THREE.Texture {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=256
  if(pattern){
    const ctx=canvas.getContext('2d')!;ctx.fillStyle=pattern.colors[0];ctx.fillRect(0,0,256,256)
    for(let i=0;i<70;i++){
      const r=(key:string)=>draw(pattern.seed,`${i}:${key}`),x=r('x')*256,y=r('y')*256
      ctx.fillStyle=pattern.colors[i%pattern.colors.length]
      // Repeat edge-crossing patches so the pattern tiles without a border.
      for(const dx of [-256,0,256])for(const dy of [-256,0,256]){
        ctx.beginPath()
        for(let j=0;j<9;j++){const theta=j/9*Math.PI*2,radius=12+r(`radius:${j}`)*27;const px=x+dx+Math.cos(theta)*radius,py=y+dy+Math.sin(theta)*radius*.65;if(j===0)ctx.moveTo(px,py);else ctx.lineTo(px,py)}
        ctx.closePath();ctx.fill()
      }
    }
  }
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping
  return texture
}
/** Both fabric and ink are shaded on the real mesh surface; no decal geometry. */
function createGarmentMaterial(color:string,hem:number,graphic?:ShirtGraphic,pattern?:FabricPattern){
  const ink=graphicTexture(graphic),fabric=fabricTexture(pattern)
  const material=new THREE.MeshStandardMaterial({roughness:.85})
  const uniforms={garmentColor:{value:new THREE.Color(color)},garmentHem:{value:hem},garmentPrint:{value:ink},garmentFabric:{value:fabric},
    hasFabric:{value:pattern?1:0},printSize:{value:new THREE.Vector2(graphic?.width??1,graphic?.height??1)},printCenter:{value:graphic?.centerY??0}}
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms)
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 clothingPosition;\nvarying vec2 clothingUv;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nclothingPosition = position;\nclothingUv = uv;')
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 clothingPosition; varying vec2 clothingUv;
      uniform vec3 garmentColor; uniform float garmentHem;
      uniform sampler2D garmentPrint; uniform sampler2D garmentFabric;
      uniform float hasFabric; uniform vec2 printSize; uniform float printCenter;
    `).replace('#include <color_fragment>',`#include <color_fragment>
      if(clothingPosition.y >= garmentHem){
        diffuseColor.rgb = garmentColor;
        if(hasFabric > 0.5) diffuseColor.rgb = texture2D(garmentFabric, clothingUv * vec2(3.0, 2.0)).rgb;
        vec2 printUv = vec2(clothingPosition.x, clothingPosition.y - printCenter) / printSize + 0.5;
        if(clothingPosition.z > 0.0 && all(greaterThanEqual(printUv, vec2(0.0))) && all(lessThanEqual(printUv, vec2(1.0)))){
          vec4 ink = texture2D(garmentPrint, printUv);
          diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, ink.a);
        }
      }
    `)
  }
  material.customProgramCacheKey=()=> 'student-garment-v2'
  return {material,dispose:()=>{material.dispose();ink.dispose();fabric.dispose()}}
}
export function createShirtMaterial(shirt:ShirtDefinition){return createGarmentMaterial(shirt.color,shirt.hemY,shirt.graphic,shirt.pattern)}
export function createHatMaterial(hat:HatDefinition){return createGarmentMaterial(hat.color,-1,hat.graphic)}
const hatShapes={
  snapback:()=>[
    new THREE.SphereGeometry(.27,32,16,0,Math.PI*2,0,Math.PI/2).scale(1,.8,1),
    new THREE.CylinderGeometry(1,1,1,24).scale(.28,.025,.22).translate(0,0,.25),
    new THREE.BoxGeometry(.18,.045,.035).translate(0,.025,-.265),
    new THREE.SphereGeometry(.03,10,8).translate(0,.216,0),
  ],
  helmet:()=>[
    new THREE.SphereGeometry(.3,32,16,0,Math.PI*2,0,Math.PI*.56).scale(1,.85,1),
    new THREE.CylinderGeometry(.315,.315,.035,32,1,true).translate(0,-.035,0),
  ],
}
export function createHatGeometry(hat:HatDefinition){
  const parts=hatShapes[hat.shape](),geometry=mergeGeometries(parts)!
  parts.forEach(part=>part.dispose());return geometry
}
