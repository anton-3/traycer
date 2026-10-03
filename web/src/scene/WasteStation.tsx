import type { Layout } from '../config/layout'
import type { Bin } from '../sim/world'
import { useSim } from '../store'
import { Sign } from './Sign'
import { THEME } from './theme'

/** Wasted mass at which a food bin shows as full. */
const BIN_FULL_KG = 4

function BinMesh({ bin, slot, depth, height }: { bin: Bin; slot: number; depth: number; height: number }) {
  const wastedKg = useSim((s) => s.hud.summary.foods.find((f) => f.foodId === bin.foodId)?.wastedKg ?? 0)
  const width = slot * 0.82
  const fill = bin.kind === 'food' ? Math.min(1, wastedKg / BIN_FULL_KG) : 0
  const body = bin.kind === 'landfill' ? '#3b4252' : THEME.binBody
  return (
    <group position={[bin.x, 0, bin.z]}>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, depth]} />
        <meshStandardMaterial color={body} />
      </mesh>
      {/* Dark opening, then the contents rising inside it. */}
      <mesh position={[0, height + 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width - 0.14, depth - 0.14]} />
        <meshStandardMaterial color="#232732" />
      </mesh>
      {bin.kind === 'food' && fill > 0 && (
        <mesh position={[0, height + 0.01 + fill * 0.12, 0]} castShadow>
          <boxGeometry args={[width - 0.18, 0.02 + fill * 0.24, depth - 0.18]} />
          <meshStandardMaterial color={bin.color} roughness={0.9} />
        </mesh>
      )}
      {bin.kind === 'trays' &&
        [0, 1, 2, 3].map((i) => (
          <mesh key={i} position={[0, height + 0.03 + i * 0.05, 0]} castShadow>
            <boxGeometry args={[width - 0.2, 0.035, depth - 0.25]} />
            <meshStandardMaterial color={THEME.tray} />
          </mesh>
        ))}
    </group>
  )
}

/** Tray return with one bin per menu food. Food bins fill up as waste comes in. */
export function WasteStation({ layout, bins }: { layout: Layout; bins: Bin[] }) {
  const ws = layout.wasteStation
  const slot = (ws.maxX - ws.minX) / bins.length
  const depth = ws.maxZ - ws.minZ
  return (
    <group>
      {bins.map((bin) => (
        <group key={bin.id}>
          <BinMesh bin={bin} slot={slot} depth={depth} height={ws.height} />
          <Sign
            text={bin.label}
            width={slot * 0.8}
            height={0.36}
            position={[bin.x, 1.75, layout.room.minZ + 0.09]}
            background="#ffffff"
            color={THEME.slate}
            dot={bin.kind === 'food' ? bin.color : undefined}
          />
        </group>
      ))}
    </group>
  )
}
