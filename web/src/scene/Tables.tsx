import type { Layout, TableSpec } from '../config/layout'
import type { Seat } from '../sim/world'
import { useSim } from '../store'
import { THEME } from './theme'
import { CHAIR_SEAT_Y, CHAIR_SEAT_THICKNESS, CHAIR_BACK_OFFSET } from './agentPose'

const TABLE_HEIGHT = 0.76
/** Diners needed at a table before it counts as a conversation. */
export const GROUP_SIZE = 2

function Chair({ seat }: { seat: Seat }) {
  return (
    <group position={[seat.x, 0, seat.z]}>
      <mesh position={[0, 0.22, 0]} castShadow>
        <boxGeometry args={[0.08, 0.44, 0.08]} />
        <meshStandardMaterial color={THEME.post} />
      </mesh>
      <mesh position={[0, CHAIR_SEAT_Y, 0]} castShadow>
        <boxGeometry args={[0.5, CHAIR_SEAT_THICKNESS, CHAIR_BACK_OFFSET * 2 + 0.07]} />
        <meshStandardMaterial color={THEME.chair} />
      </mesh>
      <mesh position={[0, 0.78, -seat.facing * CHAIR_BACK_OFFSET]} castShadow>
        <boxGeometry args={[0.5, 0.5, 0.07]} />
        <meshStandardMaterial color={THEME.chair} />
      </mesh>
    </group>
  )
}

function Table({ table, seats }: { table: TableSpec; seats: Seat[] }) {
  const occupied = useSim((s) => s.hud.tableOccupancy[table.id] ?? 0)
  const hasGroup = occupied >= GROUP_SIZE

  return (
    <group>
      <group position={[table.x, 0, table.z]}>
        <mesh position={[0, TABLE_HEIGHT, 0]} castShadow receiveShadow>
          <boxGeometry args={[table.width, 0.08, table.depth]} />
          <meshStandardMaterial color={THEME.wood} roughness={0.7} />
        </mesh>
        {[-1, 1].flatMap((sx) =>
          [-1, 1].map((sz) => (
            <mesh key={`${sx}${sz}`} position={[sx * (table.width / 2 - 0.15), TABLE_HEIGHT / 2, sz * (table.depth / 2 - 0.15)]} castShadow>
              <boxGeometry args={[0.09, TABLE_HEIGHT, 0.09]} />
              <meshStandardMaterial color={THEME.woodDark} />
            </mesh>
          )),
        )}
        {/* A faint floor ring indicates a group without making tables selectable. */}
        {hasGroup && (
          <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[table.width * 0.78, table.width * 0.78 + 0.05, 48]} />
            <meshBasicMaterial color="#8b93b8" transparent opacity={0.5} />
          </mesh>
        )}
      </group>
      {seats.map((seat) => (
        <Chair key={seat.id} seat={seat} />
      ))}
    </group>
  )
}

export function Tables({ layout, seats }: { layout: Layout; seats: Seat[] }) {
  return (
    <group>
      {layout.tables.map((table) => (
        <Table key={table.id} table={table} seats={seats.filter((s) => s.tableId === table.id)} />
      ))}
    </group>
  )
}
