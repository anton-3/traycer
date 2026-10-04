import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import { RemoteSimulationSource } from '../data/remote'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { foodById } from '../config/foods'
import type { Agent } from '../sim/engine'
import { useSim } from '../store'
import { THEME } from './theme'
import { localThought, showConversationWords, studentThought } from './bubbleText'

const MAX_AGENTS = 128
const MAX_FOODS_PER_TRAY = 12
const SEATED_DROP = 0.2
const TABLE_TOP = 0.82

const matrix = new THREE.Matrix4()
const position = new THREE.Vector3()
const foodPosition = new THREE.Vector3()
const quaternion = new THREE.Quaternion()
const scale = new THREE.Vector3()
const color = new THREE.Color()
const UP = new THREE.Vector3(0, 1, 0)
const NO_ROTATION = new THREE.Quaternion()

/** Lambert material that also emits its own instance color, for the soft glow. */
function useGlowMaterial() {
  return useMemo(() => {
    const material = new THREE.MeshLambertMaterial()
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.3;',
      )
    }
    return material
  }, [])
}

function useHaloTexture() {
  return useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const ctx = canvas.getContext('2d')!
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    gradient.addColorStop(0, 'rgba(255,255,255,0.9)')
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.35)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
    return new THREE.CanvasTexture(canvas)
  }, [])
}

const isWalking = (a: Agent) => (!a.serverId || a.activity === 'walking') && a.phase !== 'eating' && a.phase !== 'dumping' && a.path.length > 0

/** Fraction of a serving still on the tray. Shrinks while the diner eats. */
function remaining(agent: Agent, eatenFraction: number): number {
  if (agent.phase === 'eating') {
    const progress = agent.eatDuration > 0 ? 1 - agent.timer / agent.eatDuration : 1
    return 1 - eatenFraction * Math.min(1, Math.max(0, progress))
  }
  const hasEaten = agent.phase === 'toReturn' || agent.phase === 'dumping'
  return hasEaten ? 1 - eatenFraction : 1
}

/**
 * Draws every diner, their tray, and the food on it with instanced meshes.
 * Reads agent state straight from the simulation source each frame, so
 * movement never goes through React state.
 */
export function Agents() {
  const bodies = useRef<THREE.InstancedMesh>(null)
  const heads = useRef<THREE.InstancedMesh>(null)
  const halos = useRef<THREE.InstancedMesh>(null)
  const trays = useRef<THREE.InstancedMesh>(null)
  const foods = useRef<THREE.InstancedMesh>(null)
  const glow = useGlowMaterial()
  const haloTexture = useHaloTexture()
  const haloGeometry = useMemo(() => new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2), [])

  useFrame(({ clock }) => {
    const { source } = useSim.getState()
    const agents = source.agents
    const count = Math.min(agents.length, MAX_AGENTS)
    let trayCount = 0
    let foodCount = 0

    for (let i = 0; i < count; i++) {
      const a = agents[i]
      const seated = a.phase === 'eating'
      const bob = isWalking(a) ? Math.abs(Math.sin(clock.elapsedTime * 9 + a.id)) * 0.06 : 0
      const lift = (seated ? -SEATED_DROP : 0) + bob
      color.set(a.color)

      matrix.makeTranslation(a.x, 0.5 + lift, a.z)
      bodies.current!.setMatrixAt(i, matrix)
      bodies.current!.setColorAt(i, color)
      matrix.makeTranslation(a.x, 1.16 + lift, a.z)
      heads.current!.setMatrixAt(i, matrix)
      heads.current!.setColorAt(i, color)
      matrix.makeTranslation(a.x, 0.03, a.z)
      halos.current!.setMatrixAt(i, matrix)
      halos.current!.setColorAt(i, color)

      if (a.tray.length === 0) continue
      // On the table while eating, otherwise carried in front of the diner.
      const yaw = seated ? 0 : Math.atan2(a.hx, a.hz)
      if (seated) position.set(a.x, TABLE_TOP, a.z + a.hz * 0.68)
      else position.set(a.x + a.hx * 0.42, 0.74 + bob, a.z + a.hz * 0.42)
      quaternion.setFromAxisAngle(UP, yaw)
      matrix.compose(position, quaternion, scale.set(1, 1, 1))
      trays.current!.setMatrixAt(trayCount++, matrix)

      const cos = Math.cos(yaw)
      const sin = Math.sin(yaw)
      const shown = Math.min(a.tray.length, MAX_FOODS_PER_TRAY)
      for (let k = 0; k < shown; k++) {
        const serving = a.tray[k]
        const left = serving.remainingGrams !== undefined ? serving.remainingGrams / serving.servedGrams : remaining(a, serving.eatenFraction)
        if (left < 0.03) continue
        const cols=shown>6?4:2
        const lx = ((k % cols) - (cols-1)/2) * (shown>6?.12:.24)
        const lz = (Math.floor(k / cols) - (Math.ceil(shown / cols) - 1) / 2) * .13
        const size = 0.35 + 0.65 * Math.sqrt(left)
        foodPosition.set(position.x + lx * cos + lz * sin, position.y + 0.035, position.z - lx * sin + lz * cos)
        matrix.compose(foodPosition, NO_ROTATION, scale.set(size, size, size))
        foods.current!.setMatrixAt(foodCount, matrix)
        foods.current!.setColorAt(foodCount, color.set(foodById(serving.foodId).color))
        foodCount++
      }
    }

    for (const mesh of [bodies.current!, heads.current!, halos.current!]) {
      mesh.count = count
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    // Raycasting caches these bounds, including when no agents have arrived yet.
    // Keep them current as instances spawn, move, and leave so hover/clicks hit.
    bodies.current!.computeBoundingSphere()
    heads.current!.computeBoundingSphere()
    trays.current!.count = trayCount
    trays.current!.instanceMatrix.needsUpdate = true
    foods.current!.count = foodCount
    foods.current!.instanceMatrix.needsUpdate = true
    if (foods.current!.instanceColor) foods.current!.instanceColor.needsUpdate = true
  })

  const selectStudent = useSim(s => s.selectStudent)
  const onPointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    document.body.style.cursor = 'pointer'
  }
  const onPointerOut = () => {
    document.body.style.cursor = 'auto'
  }
  return (
    <group>
      <SpeechBubbles />
      <instancedMesh onPointerOver={onPointerOver} onPointerOut={onPointerOut} onClick={e => { if(e.delta > 4 || e.instanceId === undefined) return; e.stopPropagation(); selectStudent(useSim.getState().source.agents[e.instanceId]?.id ?? null) }} ref={bodies} args={[undefined, undefined, MAX_AGENTS]} material={glow} frustumCulled={false} castShadow>
        <capsuleGeometry args={[0.26, 0.42, 6, 14]} />
      </instancedMesh>
      <instancedMesh onPointerOver={onPointerOver} onPointerOut={onPointerOut} onClick={e => { if(e.delta > 4 || e.instanceId === undefined) return; e.stopPropagation(); selectStudent(useSim.getState().source.agents[e.instanceId]?.id ?? null) }} ref={heads} args={[undefined, undefined, MAX_AGENTS]} material={glow} frustumCulled={false} castShadow>
        <sphereGeometry args={[0.25, 18, 14]} />
      </instancedMesh>
      <instancedMesh ref={halos} args={[haloGeometry, undefined, MAX_AGENTS]} frustumCulled={false}>
        <meshBasicMaterial map={haloTexture} transparent opacity={0.6} depthWrite={false} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={trays} args={[undefined, undefined, MAX_AGENTS]} frustumCulled={false} castShadow>
        <boxGeometry args={[0.56, 0.035, 0.4]} />
        <meshStandardMaterial color={THEME.tray} />
      </instancedMesh>
      <instancedMesh ref={foods} args={[undefined, undefined, MAX_AGENTS * MAX_FOODS_PER_TRAY]} frustumCulled={false}>
        <sphereGeometry args={[0.085, 10, 8]} />
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>
    </group>
  )
}

function SpeechBubbles() {
  const source = useSim(s => s.source)
  const selectedId = useSim(s => s.selectedStudentId)
  useSim(s => s.hud)
  const remote = source instanceof RemoteSimulationSource ? source : null
  const selected = source.agents.find(a => a.id === selectedId)
  const student = selected?.serverId ? remote?.details.get(selected.serverId)?.student : undefined
  const active = remote?.messages.filter(m => source.time * 1000 >= m.started && source.time * 1000 < m.ends) ?? []
  // One current utterance per speaker; other conversations remain clickable.
  const speaking = new Map(active.map(message => [message.speaker, message]))
  return <group>{source.agents.filter(a => a.id === selectedId || a.serverId && speaking.has(a.serverId)).map(a => {
    const message = a.serverId ? speaking.get(a.serverId) : undefined
    const words = message && showConversationWords(message, student)
    const thought = a.id === selectedId ? student
      ? studentThought(student, source.time * 1000, id => foodById(id).name, remote?.config?.menu[student.station]?.id, !!message)
      : localThought(a) : undefined
    return <AgentBubbles key={a.serverId ?? a.id} agentId={a.id} thought={thought} speech={message ? words ? message.text : '…' : undefined} name={a.name ?? `Student ${a.id}`} expanded={!!words} />
  })}</group>
}

function AgentBubbles({ agentId, thought, speech, name, expanded }: {
  agentId: number; thought?: string; speech?: string; name: string; expanded: boolean
}) {
  const anchor = useRef<THREE.Group>(null)
  const selectStudent = useSim(s => s.selectStudent)
  useFrame(() => {
    const agent = useSim.getState().source.agents.find(a => a.id === agentId)
    if (anchor.current && agent) anchor.current.position.set(agent.x, agent.phase === 'eating' ? 1.6 : 1.8, agent.z)
  })
  return <group ref={anchor}>
    {/* Omit distanceFactor: bubbles stay in screen pixels in both camera modes. */}
    <Html center style={{ pointerEvents: 'none' }}>
      <div className="agent-bubbles">
        {thought && <div className="thought-bubble" role="status" aria-label={`${name}: ${thought}`}>{thought}</div>}
        {speech && <button
          className={`speech-bubble${expanded ? ' speech-bubble-words' : ' speech-bubble-preview'}`}
          aria-label={expanded ? `${name}: ${speech}` : `Follow ${name}'s conversation`}
          title={expanded ? name : `Follow ${name}'s conversation`}
          onPointerDown={event => event.stopPropagation()}
          onPointerUp={event => event.stopPropagation()}
          onWheel={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); selectStudent(agentId) }}
        >{speech}</button>}
      </div>
    </Html>
  </group>
}
