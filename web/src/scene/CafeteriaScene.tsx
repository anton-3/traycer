import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import type * as THREE from 'three'
import { useSim } from '../store'
import { Agents } from './Agents'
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
  const camera = useThree((s) => s.camera) as THREE.OrthographicCamera
  const size = useThree((s) => s.size)
  useEffect(() => {
    camera.zoom = Math.min(size.width / FIT_WIDTH, size.height / FIT_HEIGHT)
    camera.updateProjectionMatrix()
  }, [camera, size])
  return null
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
      onPointerMissed={() => selectTable(null)}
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
      <OrbitControls makeDefault target={[0, 0.5, 0]} maxPolarAngle={Math.PI / 2.3} minZoom={12} maxZoom={120} />
    </Canvas>
  )
}
