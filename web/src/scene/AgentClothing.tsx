import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { HATS, SHIRTS, resolveAppearance } from '../config/wardrobe'
import { useSim } from '../store'
import { createHatGeometry, createHatMaterial, createShirtMaterial } from './clothing'
import { agentLift, bodyCenterY, isSeated, BODY_RADIUS, BODY_LENGTH, SEATED_BODY_SCALE_Y, MAX_AGENTS } from './agentPose'

/** One instanced batch per style, allowing mixed outfits without one draw per student. */
function ClothingBatch({ kind, styleId }: { kind: 'body' | 'shirt' | 'hat'; styleId: string }) {
  const mesh = useRef<THREE.InstancedMesh>(null)
  const studentIds = useRef<number[]>([])
  const resources = useMemo(() => {
    if (kind === 'body') {
      const geometry = new THREE.CapsuleGeometry(BODY_RADIUS, BODY_LENGTH, 6, 32)
      const material = new THREE.MeshLambertMaterial()
      material.onBeforeCompile = shader => { shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * 0.3;') }
      return { geometry, material, dispose: () => { geometry.dispose(); material.dispose() } }
    }
    if (kind === 'shirt') {
      const shirt = createShirtMaterial(SHIRTS[styleId])
      const geometry = new THREE.CapsuleGeometry(BODY_RADIUS, BODY_LENGTH, 6, 32)
      return { geometry, material: shirt.material, dispose: () => { geometry.dispose(); shirt.dispose() } }
    }
    const geometry = createHatGeometry(HATS[styleId])
    const hat = createHatMaterial(HATS[styleId])
    return { geometry, material:hat.material, dispose: () => { geometry.dispose(); hat.dispose() } }
  }, [kind, styleId])
  useEffect(() => () => resources.dispose(), [resources])
  const transform = useMemo(() => new THREE.Object3D(), [])
  const bodyColor = useMemo(() => new THREE.Color(), [])

  useFrame(({ clock }) => {
    const agents = useSim.getState().source.agents.slice(0, MAX_AGENTS)
    const ids: number[] = []
    for (const agent of agents) {
      const appearance = resolveAppearance(agent.appearance)
      if (kind === 'body' ? appearance.shirt !== null : appearance[kind] !== styleId) continue
      transform.position.set(agent.x, kind === 'hat' ? HATS[styleId].height + agentLift(agent, clock.elapsedTime) : bodyCenterY(agent, clock.elapsedTime), agent.z)
      transform.scale.set(1, kind !== 'hat' && isSeated(agent) ? SEATED_BODY_SCALE_Y : 1, 1)
      transform.rotation.set(0, Math.atan2(agent.hx, agent.hz), 0)
      transform.updateMatrix()
      mesh.current!.setMatrixAt(ids.length, transform.matrix)
      if (kind !== 'hat') mesh.current!.setColorAt(ids.length, bodyColor.set(agent.color))
      ids.push(agent.id)
    }
    studentIds.current = ids
    mesh.current!.count = ids.length
    mesh.current!.instanceMatrix.needsUpdate = true
    if (mesh.current!.instanceColor) mesh.current!.instanceColor.needsUpdate = true
    mesh.current!.computeBoundingSphere()
  })

  const select = (event: ThreeEvent<MouseEvent>) => {
    if (event.delta > 4 || event.instanceId === undefined) return
    event.stopPropagation()
    useSim.getState().selectStudent(studentIds.current[event.instanceId] ?? null)
  }
  return <instancedMesh ref={mesh} args={[resources.geometry, resources.material, MAX_AGENTS]} dispose={null} frustumCulled={false} castShadow onClick={select}
    onPointerOver={event => { event.stopPropagation(); document.body.style.cursor = 'pointer' }}
    onPointerOut={() => { document.body.style.cursor = 'auto' }} />
}

export function AgentClothing() {
  return <group>
    <ClothingBatch kind="body" styleId="body" />
    {Object.keys(SHIRTS).map(id => <ClothingBatch key={`shirt:${id}`} kind="shirt" styleId={id} />)}
    {Object.keys(HATS).map(id => <ClothingBatch key={`hat:${id}`} kind="hat" styleId={id} />)}
  </group>
}
