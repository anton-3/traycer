import { useMemo } from 'react'
import * as THREE from 'three'
import type { Layout } from '../config/layout'
import { Sign } from './Sign'
import { THEME } from './theme'

const GLASS_HEIGHT = 1.1

function useTileTexture(width: number, depth: number) {
  return useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = THEME.floor
    ctx.fillRect(0, 0, 128, 128)
    ctx.strokeStyle = THEME.floorLine
    ctx.lineWidth = 3
    ctx.strokeRect(0, 0, 128, 128)
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping
    // One tile per 2 m.
    tex.repeat.set(width / 2, depth / 2)
    tex.anisotropy = 8
    return tex
  }, [width, depth])
}

interface LowWallProps {
  /** Segment endpoints on the ground. Must be axis-aligned. */
  from: [number, number]
  to: [number, number]
  height: number
  thickness: number
}

/** Waist-high wall with a glass panel on top, so the camera can see over it. */
function LowWall({ from, to, height, thickness }: LowWallProps) {
  const alongZ = from[0] === to[0]
  const length = alongZ ? Math.abs(to[1] - from[1]) : Math.abs(to[0] - from[0])
  const mullions = Math.max(1, Math.round(length / 2.2))
  return (
    <group position={[(from[0] + to[0]) / 2, 0, (from[1] + to[1]) / 2]} rotation={[0, alongZ ? Math.PI / 2 : 0, 0]}>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[length, height, thickness]} />
        <meshStandardMaterial color={THEME.wall} />
      </mesh>
      <mesh position={[0, height + GLASS_HEIGHT / 2, 0]}>
        <boxGeometry args={[length, GLASS_HEIGHT, 0.05]} />
        <meshStandardMaterial color={THEME.glass} transparent opacity={0.22} roughness={0.1} depthWrite={false} />
      </mesh>
      <mesh position={[0, height + GLASS_HEIGHT, 0]}>
        <boxGeometry args={[length, 0.08, 0.16]} />
        <meshStandardMaterial color={THEME.frame} />
      </mesh>
      {Array.from({ length: mullions + 1 }, (_, i) => (
        <mesh key={i} position={[-length / 2 + (length * i) / mullions, height + GLASS_HEIGHT / 2, 0]}>
          <boxGeometry args={[0.08, GLASS_HEIGHT, 0.1]} />
          <meshStandardMaterial color={THEME.frame} />
        </mesh>
      ))}
    </group>
  )
}

function Sconce({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh>
        <boxGeometry args={[0.22, 0.34, 0.22]} />
        <meshStandardMaterial color={THEME.warmLight} emissive={THEME.warmLight} emissiveIntensity={1.6} />
      </mesh>
      <pointLight color={THEME.warmLight} intensity={6} distance={7} decay={2} />
    </group>
  )
}

export function Room({ layout }: { layout: Layout }) {
  const { room, entrance, counter, wasteStation } = layout
  const width = room.maxX - room.minX
  const depth = room.maxZ - room.minZ
  const cx = (room.minX + room.maxX) / 2
  const cz = (room.minZ + room.maxZ) / 2
  const t = room.wallThickness
  const tile = useTileTexture(width, depth)
  const doorMin = entrance.x - entrance.width / 2
  const doorMax = entrance.x + entrance.width / 2
  const frontZ = room.maxZ + t / 2
  const postHeight = 2.7
  const signY = room.wallHeight - 0.75

  return (
    <group>
      <mesh position={[cx, -0.26, cz]} receiveShadow>
        <boxGeometry args={[width + 2 * t + 0.8, 0.5, depth + 2 * t + 0.8]} />
        <meshStandardMaterial color={THEME.base} />
      </mesh>
      <mesh position={[cx, 0, cz]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial map={tile} roughness={0.9} />
      </mesh>

      {/* Tall back walls. */}
      <mesh position={[room.minX - t / 2, room.wallHeight / 2, cz]} castShadow receiveShadow>
        <boxGeometry args={[t, room.wallHeight, depth + 2 * t]} />
        <meshStandardMaterial color={THEME.wall} />
      </mesh>
      <mesh position={[cx, room.wallHeight / 2, room.minZ - t / 2]} castShadow receiveShadow>
        <boxGeometry args={[width + 2 * t, room.wallHeight, t]} />
        <meshStandardMaterial color={THEME.wall} />
      </mesh>

      {/* Low front walls with glass, split around the entrance. */}
      <LowWall from={[room.minX, frontZ]} to={[doorMin, frontZ]} height={room.lowWallHeight} thickness={t} />
      <LowWall from={[doorMax, frontZ]} to={[room.maxX + t, frontZ]} height={room.lowWallHeight} thickness={t} />
      <LowWall from={[room.maxX + t / 2, room.minZ]} to={[room.maxX + t / 2, room.maxZ]} height={room.lowWallHeight} thickness={t} />

      {/* Entrance posts and header. */}
      {[doorMin - 0.2, doorMax + 0.2].map((x) => (
        <mesh key={x} position={[x, postHeight / 2, frontZ]} castShadow>
          <boxGeometry args={[0.45, postHeight, 0.5]} />
          <meshStandardMaterial color={THEME.wall} />
        </mesh>
      ))}
      <Sign text="Entrance" width={entrance.width + 0.7} height={0.62} position={[entrance.x, postHeight - 0.25, frontZ + 0.3]} />

      {/* Wall signs over the two stations. */}
      <Sign
        text="Food Serving"
        width={Math.min(9, counter.maxZ - counter.minZ)}
        height={0.7}
        position={[room.minX + 0.09, signY, (counter.minZ + counter.maxZ) / 2]}
        rotationY={Math.PI / 2}
      />
      <Sign
        text="Tray Return & Waste Station"
        width={wasteStation.maxX - wasteStation.minX}
        height={0.7}
        position={[(wasteStation.minX + wasteStation.maxX) / 2, signY, room.minZ + 0.09]}
      />

      <Sconce position={[room.minX + 0.15, 2.1, room.maxZ - 2.5]} />
      <Sconce position={[room.minX + 2.2, 2.1, room.minZ + 0.15]} />
      <Sconce position={[room.maxX - 0.8, 2.1, room.minZ + 0.15]} />
    </group>
  )
}
