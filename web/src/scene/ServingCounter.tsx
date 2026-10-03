import { foodById } from '../config/foods'
import type { Layout } from '../config/layout'
import type { Station } from '../sim/world'
import { Sign } from './Sign'
import { THEME } from './theme'

const PAN_LENGTH = 1.7

/** The serving counter, with one food pan per menu item. */
export function ServingCounter({ layout, stations }: { layout: Layout; stations: Station[] }) {
  const { counter } = layout
  const width = counter.maxX - counter.minX
  const length = counter.maxZ - counter.minZ
  const cx = (counter.minX + counter.maxX) / 2
  const cz = (counter.minZ + counter.maxZ) / 2
  const top = counter.height
  const panLength=Math.min(PAN_LENGTH,stations.length>1?Math.abs(stations[0].z-stations[1].z)*.8:PAN_LENGTH)

  return (
    <group>
      <mesh position={[cx, top / 2, cz]} castShadow receiveShadow>
        <boxGeometry args={[width, top, length]} />
        <meshStandardMaterial color={THEME.counter} />
      </mesh>
      <mesh position={[cx, top + 0.03, cz]} receiveShadow>
        <boxGeometry args={[width + 0.1, 0.06, length + 0.1]} />
        <meshStandardMaterial color={THEME.steel} metalness={0.3} roughness={0.4} />
      </mesh>
      {/* Tray rail along the diner side. */}
      <mesh position={[counter.maxX + 0.18, top - 0.18, cz]} castShadow>
        <boxGeometry args={[0.3, 0.05, length]} />
        <meshStandardMaterial color={THEME.steelDark} metalness={0.3} roughness={0.4} />
      </mesh>
      {/* Sneeze guard. */}
      <mesh position={[counter.maxX - 0.12, top + 0.42, cz]}>
        <boxGeometry args={[0.04, 0.7, length - 0.4]} />
        <meshStandardMaterial color={THEME.glass} transparent opacity={0.28} roughness={0.1} depthWrite={false} />
      </mesh>
      <mesh position={[cx + 0.1, top + 0.78, cz]}>
        <boxGeometry args={[width * 0.7, 0.05, length - 0.3]} />
        <meshStandardMaterial color={THEME.steel} metalness={0.3} roughness={0.4} />
      </mesh>

      {stations.map((station) => {
        const food = foodById(station.foodId)
        return (
          <group key={station.foodId} position={[cx - 0.05, top + 0.06, station.z]}>
            <mesh>
              <boxGeometry args={[width * 0.62, 0.1, panLength]} />
              <meshStandardMaterial color={THEME.steelDark} metalness={0.4} roughness={0.4} />
            </mesh>
            <mesh position={[0, 0.05, 0]}>
              <boxGeometry args={[width * 0.52, 0.1, Math.max(.1,panLength - 0.16)]} />
              <meshStandardMaterial color={food.color} roughness={0.8} />
            </mesh>
            {/* A few lumps so the pan reads as food, not paint. */}
            {Array.from({ length: 7 }, (_, i) => (
              <mesh key={i} position={[((i % 2) - 0.5) * 0.36, 0.1, ((i + 0.5) / 7 - 0.5) * Math.max(.1,panLength - 0.4)]}>
                <sphereGeometry args={[0.13, 8, 6]} />
                <meshStandardMaterial color={food.color} roughness={0.8} />
              </mesh>
            ))}
            <Sign
              text={food.name}
              width={1.3}
              height={0.3}
              position={[counter.maxX - cx + 0.06, -0.5, 0]}
              rotationY={Math.PI / 2}
              background="#ffffff"
              color={THEME.slate}
              dot={food.color}
            />
          </group>
        )
      })}
    </group>
  )
}

export function Stanchions({ layout }: { layout: Layout }) {
  const { x, minZ, maxZ, posts } = layout.stanchions
  const zs = Array.from({ length: posts }, (_, i) => minZ + ((maxZ - minZ) * i) / (posts - 1))
  return (
    <group>
      {zs.map((z) => (
        <group key={z} position={[x, 0, z]}>
          <mesh position={[0, 0.03, 0]} castShadow>
            <cylinderGeometry args={[0.2, 0.22, 0.06, 16]} />
            <meshStandardMaterial color={THEME.post} />
          </mesh>
          <mesh position={[0, 0.5, 0]} castShadow>
            <cylinderGeometry args={[0.045, 0.045, 1, 10]} />
            <meshStandardMaterial color={THEME.post} />
          </mesh>
          <mesh position={[0, 1.02, 0]}>
            <sphereGeometry args={[0.07, 10, 8]} />
            <meshStandardMaterial color={THEME.post} />
          </mesh>
        </group>
      ))}
      <mesh position={[x, 0.9, (minZ + maxZ) / 2]}>
        <boxGeometry args={[0.035, 0.035, maxZ - minZ]} />
        <meshStandardMaterial color={THEME.post} />
      </mesh>
    </group>
  )
}
