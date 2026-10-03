import type { Layout, PlanterSpec } from '../config/layout'
import { THEME } from './theme'

/** Cheap repeatable noise in [0, 1) so foliage looks varied but never changes between renders. */
const noise = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

function Planter({ planter, index }: { planter: PlanterSpec; index: number }) {
  const alongZ = planter.depth > planter.width
  const long = Math.max(planter.width, planter.depth)
  const clumps = Math.max(1, Math.round(long / 0.55))
  return (
    <group position={[planter.x, 0, planter.z]}>
      <mesh position={[0, planter.height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[planter.width, planter.height, planter.depth]} />
        <meshStandardMaterial color={THEME.planter} />
      </mesh>
      {Array.from({ length: clumps }, (_, i) => {
        const along = clumps === 1 ? 0 : ((i + 0.5) / clumps - 0.5) * (long - 0.3)
        const n = index * 31 + i
        return (
          <group key={i} position={[alongZ ? 0 : along, planter.height, alongZ ? along : 0]} rotation={[0, noise(n) * Math.PI, 0]}>
            <mesh position={[0, 0.22, 0]} scale={[1, 0.9 + noise(n + 1) * 0.5, 1]} castShadow>
              <icosahedronGeometry args={[0.3, 0]} />
              <meshStandardMaterial color={THEME.leaf[i % THEME.leaf.length]} flatShading />
            </mesh>
            {[0, 1, 2].map((k) => (
              <mesh
                key={k}
                position={[(noise(n + k * 7) - 0.5) * 0.3, 0.45 + noise(n + k * 3) * 0.2, (noise(n + k * 5) - 0.5) * 0.3]}
                rotation={[(noise(n + k) - 0.5) * 0.8, 0, (noise(n + k * 2) - 0.5) * 0.8]}
                castShadow
              >
                <coneGeometry args={[0.13, 0.6, 5]} />
                <meshStandardMaterial color={THEME.leaf[(i + k + 1) % THEME.leaf.length]} flatShading />
              </mesh>
            ))}
          </group>
        )
      })}
    </group>
  )
}

export function Planters({ layout }: { layout: Layout }) {
  return (
    <group>
      {layout.planters.map((planter, i) => (
        <Planter key={i} planter={planter} index={i} />
      ))}
    </group>
  )
}
