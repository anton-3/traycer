import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import * as THREE from 'three'
import { useSim } from '../store'
import { Agents } from './Agents'
import { CameraHeading, easeCamera } from './cameraMotion'
import { Planters } from './Planters'
import { Room } from './Room'
import { ServingCounter, Stanchions } from './ServingCounter'
import { Tables } from './Tables'
import { WasteStation } from './WasteStation'

const HUD_REFRESH_SEC = 0.2
/** World units the view must fit across and down, for the isometric camera. */
const FIT_WIDTH = 29
const FIT_HEIGHT = 19.5

/** Steps the simulation each frame and refreshes the HUD snapshot a few times a second. */
function SimDriver() {
  const sinceRefresh = useRef(0)
  useFrame((_, delta) => {
    const { source, playing, speed, refreshHud } = useSim.getState()
    if (playing || source.remote) source.advance(delta * speed)
    sinceRefresh.current += delta
    if (sinceRefresh.current >= HUD_REFRESH_SEC) {
      sinceRefresh.current = 0
      refreshHud()
    }
  })
  return null
}

/** Keeps the whole room in view when the window is resized. */
function FitCamera() {
  const camera = useRef(useThree((s) => s.camera)).current as THREE.OrthographicCamera
  const size = useThree((s) => s.size)
  useEffect(() => {
    camera.zoom = Math.min(size.width / FIT_WIDTH, size.height / FIT_HEIGHT)
    camera.updateProjectionMatrix()
  }, [camera, size])
  return null
}

/** Preserve the overview while a temporary camera eases between both views. */
function CameraControls() {
  const overview = useRef(useThree((s) => s.camera)).current
  const set = useThree((s) => s.set)
  const get = useThree((s) => s.get)
  const agentId = useSim((s) => s.selectedStudentId)
  const [active, setActive] = useState(false)
  const [following, setFollowing] = useState(false)
  const agentControls = useRef<ComponentRef<typeof OrbitControls>>(null)
  const motion = useMemo(() => ({
    camera: new THREE.PerspectiveCamera(55, 1, 0.1, 200),
    goal: new THREE.PerspectiveCamera(55, 1, 0.1, 200),
    heading: new CameraHeading(),
    target: new THREE.Vector3(),
    previousTarget: new THREE.Vector3(),
    movement: new THREE.Vector3(),
    fromPosition: new THREE.Vector3(),
    fromRotation: new THREE.Quaternion(),
    fromProjection: new THREE.Matrix4(),
    selected: null as number | null,
    phase: 'overview' as 'overview' | 'enter' | 'follow' | 'leave',
    elapsed: 0,
  }), [])

  useEffect(() => () => {
    if (get().camera === motion.camera) set({ camera: overview })
  }, [get, set, overview, motion])

  useFrame((_, delta) => {
    const state = useSim.getState()
    const agent = state.source.agents.find((a) => a.id === state.selectedStudentId)
    const selected = agent?.id ?? null
    if (!agent && state.selectedStudentId !== null) state.selectStudent(null)

    if (selected !== motion.selected) {
      // Stop orbit updates while the camera projection is morphing.
      if (agentControls.current) agentControls.current.enabled = false
      setFollowing(false)
      const current = motion.phase === 'overview' ? overview : motion.camera
      motion.fromPosition.copy(current.position)
      motion.fromRotation.copy(current.quaternion)
      motion.fromProjection.copy(current.projectionMatrix)
      motion.camera.position.copy(current.position)
      motion.camera.quaternion.copy(current.quaternion)
      motion.camera.projectionMatrix.copy(current.projectionMatrix)
      motion.camera.projectionMatrixInverse.copy(current.projectionMatrix).invert()
      if (agent) motion.heading.reset(Math.atan2(agent.hx, agent.hz))
      motion.selected = selected
      motion.phase = agent ? 'enter' : 'leave'
      motion.elapsed = 0
      setActive(true)
      set({ camera: motion.camera })
    }
    if (motion.phase === 'overview') return

    if (motion.phase === 'follow' && agent) {
      // Translate both ends of the orbit with the student. Preserve the user's
      // rotation, dolly distance and pan offset instead of rebuilding the pose.
      motion.target.set(agent.x, 0.9, agent.z)
      motion.movement.subVectors(motion.target, motion.previousTarget)
      motion.camera.position.add(motion.movement)
      agentControls.current?.target.add(motion.movement)
      motion.previousTarget.copy(motion.target)
      motion.camera.aspect = get().size.width / get().size.height
      motion.camera.updateProjectionMatrix()
      return
    }

    let destination: THREE.Camera = overview
    if (agent) {
      const angle = motion.heading.advance(Math.atan2(agent.hx, agent.hz), delta)
      const hx = Math.sin(angle), hz = Math.cos(angle)
      motion.goal.position.set(agent.x - hx * 6, 5.5, agent.z - hz * 6)
      motion.target.set(agent.x, 0.9, agent.z)
      motion.goal.lookAt(motion.target)
      motion.goal.aspect = get().size.width / get().size.height
      motion.goal.updateProjectionMatrix()
      destination = motion.goal
    }

    motion.elapsed += delta
    const blend = easeCamera(motion.elapsed / 1.1)
    motion.camera.position.lerpVectors(motion.fromPosition, destination.position, blend)
    motion.camera.quaternion.slerpQuaternions(motion.fromRotation, destination.quaternion, blend)
    // Morph the projection too, avoiding a pop between orthographic and perspective.
    for (let i = 0; i < 16; i++) {
      const from = motion.fromProjection.elements[i]
      motion.camera.projectionMatrix.elements[i] = from + (destination.projectionMatrix.elements[i] - from) * blend
    }
    motion.camera.projectionMatrixInverse.copy(motion.camera.projectionMatrix).invert()

    if (blend === 1 && motion.phase === 'leave') {
      motion.phase = 'overview'
      set({ camera: overview })
      setActive(false)
    } else if (blend === 1 && motion.phase === 'enter') {
      motion.phase = 'follow'
      motion.previousTarget.copy(motion.target)
      if (agentControls.current) {
        agentControls.current.target.copy(motion.target)
        agentControls.current.update()
        agentControls.current.enabled = true
      }
      setFollowing(true)
    }
  })

  return <>
    <OrbitControls camera={overview} enabled={!active && agentId === null} makeDefault target={[0, 0.5, 0]} maxPolarAngle={Math.PI / 2.3} minZoom={12} maxZoom={120} />
    <OrbitControls
      ref={agentControls}
      camera={motion.camera}
      enabled={following && agentId !== null}
      enablePan
      enableZoom
      minDistance={2}
      maxDistance={30}
      minPolarAngle={0.1}
      maxPolarAngle={Math.PI / 2.05}
    />
  </>
}

export function CafeteriaScene() {
  const world = useSim((s) => s.source.world)
  const selectTable = useSim((s) => s.selectTable)
  const { layout } = world

  return (
    <Canvas
      orthographic
      shadows
      flat
      dpr={[1, 2]}
      camera={{ position: [30, 27, 30], near: 0.1, far: 200, zoom: 30 }}
      onPointerMissed={() => { if (useSim.getState().selectedStudentId === null) selectTable(null) }}
    >
      <FitCamera />
      <SimDriver />
      <hemisphereLight args={['#ffffff', '#cfc8e6', 1.9]} />
      <directionalLight
        position={[12, 26, 8]}
        intensity={1.5}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-22}
        shadow-camera-right={22}
        shadow-camera-top={22}
        shadow-camera-bottom={-22}
        shadow-bias={-0.0004}
      />
      <Room layout={layout} />
      <ServingCounter layout={layout} stations={world.stations} />
      <Stanchions layout={layout} />
      <Tables layout={layout} seats={world.seats} />
      <Planters layout={layout} />
      <WasteStation layout={layout} bins={world.bins} />
      <Agents />
      <CameraControls />
    </Canvas>
  )
}
