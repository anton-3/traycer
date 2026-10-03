import { Suspense, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import {
  ContactShadows,
  MapControls,
  OrthographicCamera,
  RoundedBox,
  Text,
} from "@react-three/drei";
import * as THREE from "three";
import type { MapControls as MapControlsImpl } from "three-stdlib";
import {
  type Diner,
  type Simulation,
  type Layout,
  tablesFor,
  stepSimulation,
} from "./engine";
const palette = {
  wall: "#eadfce",
  floor: "#e9dfcd",
  wood: "#d4aa74",
  chair: "#698eac",
  metal: "#b7b7ae",
  frame: "#e8e4db",
};
function Box({
  p = [0, 0, 0],
  s = [1, 1, 1],
  color = palette.wall,
  r = 0.035,
  ...props
}: {
  p?: [number, number, number];
  s?: [number, number, number];
  color?: string;
  r?: number;
} & Record<string, unknown>) {
  return (
    <RoundedBox
      args={s}
      radius={r}
      smoothness={2}
      position={p}
      castShadow
      receiveShadow
      {...props}
    >
      <meshStandardMaterial color={color} roughness={0.65} />
    </RoundedBox>
  );
}
function Sign({
  text,
  p,
  size = 0.24,
  color = "#fff",
}: {
  text: string;
  p: [number, number, number];
  size?: number;
  color?: string;
}) {
  return (
    <Text
      position={p}
      fontSize={size}
      font="/scene/dm-sans-latin-600-normal.woff"
      color={color}
      anchorX="center"
      anchorY="middle"
      maxWidth={6}
    >
      {text}
    </Text>
  );
}
function Plant({ x, z, size = 1 }: { x: number; z: number; size?: number }) {
  const leaves = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => {
        const a = i * 2.399;
        const spread = 0.12 + (i % 5) * 0.06;
        return {
          p: [
            Math.cos(a) * spread,
            0.53 + (i % 7) * 0.07,
            Math.sin(a) * spread,
          ] as [number, number, number],
          r: [Math.cos(a) * 0.7, a, Math.sin(a) * 0.8] as [
            number,
            number,
            number,
          ],
          c: ["#668339", "#839b40", "#9bad53", "#56743c"][i % 4],
        };
      }),
    [],
  );
  return (
    <group position={[x, 0, z]} scale={size}>
      <Box s={[0.83, 0.48, 0.76]} p={[0, 0.24, 0]} color="#e6d9bf" />
      <Box s={[0.72, 0.025, 0.64]} p={[0, 0.49, 0]} color="#534c30" />
      {leaves.map((l, i) => (
        <group key={i} scale={[0.13, 0.36, 0.11]} position={l.p}>
          <mesh rotation={l.r} castShadow>
            <sphereGeometry args={[1, 7, 5]} />
            <meshStandardMaterial color={l.c} roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
function Food({
  kind = 0,
  count = 14,
  spread = 0.3,
}: {
  kind?: number;
  count?: number;
  spread?: number;
}) {
  return (
    <group>
      {Array.from({ length: count }, (_, i) => {
        const a = i * 2.399,
          rr = spread * Math.sqrt((i + 0.5) / count);
        return (
          <mesh
            key={i}
            position={[
              Math.cos(a) * rr,
              0.04 + (i % 3) * 0.025,
              Math.sin(a) * rr,
            ]}
            scale={
              kind === 0
                ? [0.095, 0.055, 0.06]
                : kind === 1
                  ? [0.065, 0.045, 0.04]
                  : [0.11, 0.06, 0.075]
            }
            castShadow
          >
            <sphereGeometry args={[1, 7, 5]} />
            <meshStandardMaterial
              color={
                kind === 0
                  ? ["#a46636", "#985334", "#be7640"][i % 3]
                  : kind === 1
                    ? "#fff1c9"
                    : ["#75a54b", "#de9340", "#b6c55d"][i % 3]
              }
              roughness={0.8}
            />
          </mesh>
        );
      })}
    </group>
  );
}
function Tray({ food = 0, small = false }: { food?: number; small?: boolean }) {
  return (
    <group scale={small ? 0.7 : 1}>
      <Box s={[0.58, 0.045, 0.38]} color="#686b60" r={0.04} />
      <mesh
        position={[-0.09, 0.04, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <cylinderGeometry args={[0.15, 0.15, 0.018, 18]} />
        <meshStandardMaterial color="#f7f0df" />
      </mesh>
      <group position={[-0.09, 0.065, 0]}>
        <Food kind={food} count={9} spread={0.11} />
      </group>
      <Box
        s={[0.11, 0.035, 0.12]}
        p={[0.19, 0.045, 0]}
        color="#efc36b"
        r={0.025}
      />
    </group>
  );
}
function Chair({ x, z, side }: { x: number; z: number; side: number }) {
  return (
    <group position={[x, 0, z]} rotation={[0, side === 1 ? 0 : Math.PI, 0]}>
      <Box s={[0.53, 0.09, 0.48]} p={[0, 0.49, 0]} color={palette.chair} />
      <Box
        s={[0.53, 0.47, 0.065]}
        p={[0, 0.73, 0.235]}
        color={palette.chair}
        r={0.055}
      />
      {[-0.2, 0.2].flatMap((a) =>
        [-0.18, 0.18].map((b) => (
          <Box
            key={`${a}-${b}`}
            s={[0.042, 0.47, 0.042]}
            p={[a, 0.24, b]}
            color="#555c5b"
            r={0.008}
          />
        )),
      )}
    </group>
  );
}
function DiningTable({ x, z }: { x: number; z: number }) {
  return (
    <group>
      <Box
        s={[2.85, 0.14, 1.2]}
        p={[x, 0.83, z]}
        color={palette.wood}
        r={0.06}
      />
      {[-1.13, 1.13].flatMap((a) =>
        [-0.4, 0.4].map((b) => (
          <Box
            key={`${a}-${b}`}
            s={[0.08, 0.75, 0.08]}
            p={[x + a, 0.38, z + b]}
            color="#61605a"
            r={0.01}
          />
        )),
      )}
      {[-1, 1].flatMap((side) =>
        [-0.65, 0.65].map((offset) => (
          <Chair
            key={`${side}-${offset}`}
            x={x + offset}
            z={z + side * 0.91}
            side={side}
          />
        )),
      )}
      <Box s={[0.2, 0.19, 0.16]} p={[x, 0.99, z]} color="#eee3cd" r={0.015} />
      <mesh
        position={[x + 0.6, 0.905, z - 0.12]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <circleGeometry args={[0.05, 12]} />
        <meshStandardMaterial color="#ecd6a7" />
      </mesh>
    </group>
  );
}
function Counter() {
  return (
    <group position={[-2.35, 0, -3.85]}>
      <Box s={[7.8, 0.93, 1.1]} p={[0, 0.465, 0]} color="#b5ad98" />
      <Box s={[8, 0.11, 1.3]} p={[0, 0.99, 0]} color="#ddd5c1" />
      {[0, 1, 2].map((food) => (
        <group key={food} position={[-2.45 + food * 2.15, 1.06, 0]}>
          <Box s={[1.9, 0.09, 0.89]} color="#8d928b" r={0.04} />
          <Box s={[1.74, 0.055, 0.72]} p={[0, 0.052, 0]} color="#d1c9b4" />
          <group position={[0, 0.09, 0]} scale={[2.5, 1, 1]}>
            <Food kind={food} count={45} spread={0.31} />
          </group>
          {[-0.92, 0.92].map((x) => (
            <Box
              key={x}
              s={[0.027, 0.55, 0.027]}
              p={[x, 0.33, -0.42]}
              color="#c6c9c0"
              r={0.008}
            />
          ))}
        </group>
      ))}
      <mesh position={[0, 1.68, 0]} rotation={[0.17, 0, 0]}>
        <boxGeometry args={[7.8, 0.035, 1]} />
        <meshPhysicalMaterial
          color="#e3f1ed"
          transparent
          opacity={0.2}
          roughness={0.1}
          metalness={0.05}
          depthWrite={false}
        />
      </mesh>
      <Box s={[8.35, 0.57, 0.55]} p={[0, 2.39, -0.24]} color="#596c69" />
      <Sign text="F O O D   S E R V I N G" p={[0, 2.4, 0.048]} size={0.27} />
      <Box s={[8, 0.05, 0.1]} p={[0, 2.05, -0.22]} color="#f5d9a0" />
    </group>
  );
}
function ReturnStation() {
  return (
    <group position={[6.15, 0, -1.5]} rotation={[0, -Math.PI / 2, 0]}>
      <Box s={[5.7, 0.62, 0.4]} p={[0, 2.35, -0.25]} color="#596c69" />
      <Sign text="T R A Y   R E T U R N" p={[0, 2.35, -0.035]} size={0.24} />
      {[0, 1, 2, 3].map((kind) => (
        <group key={kind} position={[-2.1 + kind * 1.4, 0, 0]}>
          <Box
            s={[1.17, 0.95, 0.92]}
            p={[0, 0.475, 0]}
            color={["#b09270", "#adab96", "#729668", "#777f7a"][kind]}
          />
          <Box s={[1.23, 0.09, 1]} p={[0, 0.99, 0]} color="#dfd9c7" />
          <Box s={[1.04, 0.035, 0.79]} p={[0, 1.04, 0]} color="#464e41" />
          {kind < 3 && (
            <group position={[0, 1.06, 0]}>
              <Food kind={kind} count={20} spread={0.31} />
            </group>
          )}
          <Box s={[0.69, 0.48, 0.04]} p={[0, 1.64, -0.29]} color="#f3e6cf" />
          <Sign
            text={["BEANS", "RICE", "GREENS", "MIXED"][kind]}
            p={[0, 1.64, -0.265]}
            size={0.12}
          />
        </group>
      ))}
    </group>
  );
}
function Room({ layout }: { layout: Layout }) {
  return (
    <group>
      <Box s={[14, 0.3, 10]} p={[0, -0.18, 0]} color="#c8c5b9" r={0.07} />
      <Box
        s={[13.7, 0.08, 9.7]}
        p={[0, 0.005, 0]}
        color={palette.floor}
        r={0.02}
      />
      {Array.from({ length: 15 }, (_, i) => (
        <Box
          key={`x${i}`}
          s={[0.012, 0.006, 9.65]}
          p={[-6.5 + i * 0.92, 0.05, 0]}
          color="#d6cbb9"
          r={0.001}
        />
      ))}
      {Array.from({ length: 11 }, (_, i) => (
        <Box
          key={`z${i}`}
          s={[13.65, 0.006, 0.012]}
          p={[0, 0.05, -4.6 + i * 0.92]}
          color="#d6cbb9"
          r={0.001}
        />
      ))}
      <Box s={[14, 2.9, 0.22]} p={[0, 1.45, -5]} color={palette.wall} />
      <Box s={[0.22, 2.9, 10]} p={[7, 1.45, 0]} color={palette.wall} />
      <Box s={[0.22, 0.7, 10]} p={[-7, 0.35, 0]} color={palette.wall} />
      {[
        { x: -6.3, width: 1.2 },
        { x: -3.1, width: 3 },
        { x: 0, width: 3 },
        { x: 3.1, width: 3 },
        { x: 6.3, width: 1.2 },
      ].map(({ x, width }) => (
        <group key={x}>
          <Box s={[width, 0.35, 0.22]} p={[x, 0.18, 5]} color={palette.wall} />
          {[-1, 1].map((side) => (
            <Box
              key={side}
              s={[0.14, 1.5, 0.16]}
              p={[x + (side * width) / 2, 0.78, 4.94]}
              color={palette.frame}
            />
          ))}
          <mesh position={[x, 0.8, 4.94]}>
            <boxGeometry args={[width - 0.14, 1.2, 0.035]} />
            <meshPhysicalMaterial
              color="#c0d8d2"
              transparent
              opacity={0.17}
              roughness={0.13}
              depthWrite={false}
            />
          </mesh>
          <Box
            s={[width, 0.12, 0.16]}
            p={[x, 1.52, 4.94]}
            color={palette.frame}
          />
        </group>
      ))}
      {[-4.9, -2.7, -0.5, 1.7, 3.9].map((z) => (
        <group key={z}>
          <Box
            s={[0.15, 1.4, 0.15]}
            p={[-6.96, 0.77, z]}
            color={palette.frame}
          />
          <mesh position={[-6.96, 0.84, z + 1]}>
            <boxGeometry args={[0.035, 1.2, 2.05]} />
            <meshPhysicalMaterial
              color="#c0d8d2"
              transparent
              opacity={0.15}
              depthWrite={false}
            />
          </mesh>
        </group>
      ))}
      <Box s={[0.16, 0.12, 10]} p={[-6.96, 1.5, 0]} color={palette.frame} />
      <Counter />
      <ReturnStation />
      {tablesFor(layout).map((t) => (
        <DiningTable key={t.id} x={t.x} z={t.z} />
      ))}
      {[
        [-6, -4],
        [-6, 1.1],
        [-3.6, 4.1],
        [3.7, 4.1],
        [4.2, -4.15],
        [6, 3.9],
      ].map(([x, z], i) => (
        <Plant key={i} x={x} z={z} size={i === 4 ? 1.2 : 1} />
      ))}
      <group position={[-2.2, 0, 0.35]}>
        <Box s={[0.7, 0.43, 1.4]} p={[0, 0.22, 0]} color="#c4a47b" />
        <Plant x={0} z={-0.32} size={0.65} />
        <Plant x={0} z={0.32} size={0.65} />
      </group>
      {[-4.8, -3.6, -2.4, -1.2].map((x, i) => (
        <group key={x} position={[x, 0, -2.5]}>
          <mesh position={[0, 0.055, 0]}>
            <cylinderGeometry args={[0.13, 0.15, 0.07, 14]} />
            <meshStandardMaterial color="#454e48" />
          </mesh>
          <mesh position={[0, 0.46, 0]}>
            <cylinderGeometry args={[0.028, 0.028, 0.83, 10]} />
            <meshStandardMaterial color="#454e48" />
          </mesh>
          {i < 3 && (
            <Box
              s={[1.2, 0.035, 0.035]}
              p={[0.6, 0.82, 0]}
              color="#454e48"
              r={0.01}
            />
          )}
        </group>
      ))}
      <Box s={[1.2, 0.57, 0.2]} p={[-5.15, 1.9, 5]} color="#596c69" />
      <Sign text="ENTRY" p={[-5.15, 1.9, 5.11]} size={0.18} />
      <Box s={[1.2, 0.57, 0.2]} p={[5.1, 1.9, 5]} color="#596c69" />
      <Sign text="EXIT" p={[5.1, 1.9, 5.11]} size={0.18} />
      {[-5.5, 1.7, 5.3].map((x) => (
        <Box key={x} s={[0.2, 0.35, 0.1]} p={[x, 1.7, -4.85]} color="#fff0ba" />
      ))}
    </group>
  );
}
function Character({
  d,
  simulation,
  select,
  selected,
}: {
  d: Diner;
  simulation: Simulation;
  select: (id: number) => void;
  selected: boolean;
}) {
  const root = useRef<THREE.Group>(null),
    body = useRef<THREE.Group>(null),
    left = useRef<THREE.Group>(null),
    right = useRef<THREE.Group>(null),
    carried = useRef<THREE.Group>(null),
    onTable = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!root.current) return;
    root.current.visible = d.phase !== "done" && simulation.time >= d.wait;
    root.current.position.set(
      d.position[0],
      d.phase === "eating" ? 0.14 : 0,
      d.position[1],
    );
    root.current.rotation.y = d.heading;
    const walking =
      ["arriving", "seating", "returning", "leaving"].includes(d.phase) &&
      d.path.length > 0;
    const wave = walking ? Math.sin(simulation.time * 8 + d.id) * 0.5 : 0;
    if (left.current)
      left.current.rotation.x = d.phase === "eating" ? -Math.PI / 2 : wave;
    if (right.current)
      right.current.rotation.x = d.phase === "eating" ? -Math.PI / 2 : -wave;
    if (body.current)
      body.current.position.y = walking
        ? Math.abs(Math.sin(simulation.time * 8 + d.id)) * 0.026
        : 0;
    if (carried.current)
      carried.current.visible = ["seating", "returning", "depositing"].includes(
        d.phase,
      );
    if (onTable.current) {
      onTable.current.visible = d.phase === "eating";
      onTable.current.position.set(
        d.position[0],
        0.94,
        d.position[1] + Math.cos(d.heading) * 0.49,
      );
    }
  });
  return (
    <>
      <group
        ref={root}
        onClick={(e) => {
          e.stopPropagation();
          select(d.group);
        }}
      >
        <group ref={body}>
          <mesh position={[0, 0.84, 0]} castShadow>
            <sphereGeometry args={[0.16, 16, 12]} />
            <meshStandardMaterial
              color={d.color}
              emissive={d.color}
              emissiveIntensity={0.28}
              roughness={0.35}
            />
          </mesh>
          <Box
            s={[0.23, 0.32, 0.17]}
            p={[0, 0.49, 0]}
            color={d.color}
            r={0.07}
          />
          {[-1, 1].map((side) => (
            <Box
              key={side}
              s={[0.065, 0.25, 0.07]}
              p={[side * 0.17, 0.49, 0.015]}
              color={d.color}
              r={0.03}
            />
          ))}
          <group ref={left} position={[-0.07, 0.35, 0]}>
            <Box
              s={[0.075, 0.31, 0.09]}
              p={[0, -0.155, 0]}
              color={d.color}
              r={0.03}
            />
          </group>
          <group ref={right} position={[0.07, 0.35, 0]}>
            <Box
              s={[0.075, 0.31, 0.09]}
              p={[0, -0.155, 0]}
              color={d.color}
              r={0.03}
            />
          </group>
          <group ref={carried} position={[0, 0.52, 0.26]}>
            <Tray food={d.food} small />
          </group>
          {selected && (
            <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.28, 0.32, 24]} />
              <meshBasicMaterial color="#29594d" transparent opacity={0.8} />
            </mesh>
          )}
        </group>
      </group>
      <group ref={onTable}>
        <Tray food={d.food} />
      </group>
    </>
  );
}
function World({
  simulation,
  running,
  speed,
  select,
  selected,
  quality,
}: {
  simulation: Simulation;
  running: boolean;
  speed: number;
  select: (id: number) => void;
  selected: number | null;
  quality: boolean;
}) {
  const accumulator = useRef(0);
  useFrame((_, delta) => {
    if (!running) return;
    accumulator.current += Math.min(delta, 0.1) * speed;
    while (accumulator.current >= 1 / 30) {
      stepSimulation(simulation, 1 / 30);
      accumulator.current -= 1 / 30;
    }
  });
  return (
    <>
      <color attach="background" args={["#edf0e9"]} />
      <ambientLight intensity={0.7} />
      <hemisphereLight args={["#fff4d9", "#a6b6ac", 1.3]} />
      <directionalLight
        position={[-3, 10, 4]}
        intensity={2.5}
        color="#fff0d5"
        castShadow
        shadow-mapSize={[quality ? 2048 : 1024, quality ? 2048 : 1024]}
        shadow-camera-left={-11}
        shadow-camera-right={11}
        shadow-camera-top={11}
        shadow-camera-bottom={-11}
        shadow-normalBias={0.04}
      />
      <Room layout={simulation.settings.layout} />
      {simulation.diners.map((d) => (
        <Character
          key={d.id}
          d={d}
          simulation={simulation}
          select={select}
          selected={selected === d.group}
        />
      ))}
      {quality && (
        <ContactShadows
          position={[0, -0.36, 0]}
          opacity={0.25}
          scale={23}
          blur={2.5}
          far={8}
          resolution={512}
          frames={1}
        />
      )}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.39, 0]}
        receiveShadow
      >
        <planeGeometry args={[200, 200]} />
        <meshStandardMaterial color="#edf0e9" roughness={1} />
      </mesh>
    </>
  );
}
export default function Scene({
  simulation,
  running,
  speed,
  select,
  selected,
  quality,
  interactive,
  resetToken,
  zoom,
}: {
  simulation: Simulation;
  running: boolean;
  speed: number;
  select: (id: number) => void;
  selected: number | null;
  quality: boolean;
  interactive: boolean;
  resetToken: number;
  zoom: number;
}) {
  const controls = useRef<MapControlsImpl>(null);
  return (
    <Canvas
      shadows
      dpr={[1, quality ? 1.7 : 1]}
      gl={{ antialias: true }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
      }}
    >
      <OrthographicCamera
        key={`${resetToken}-${zoom}`}
        makeDefault
        position={[-15, 17, 20]}
        zoom={zoom}
        near={0.1}
        far={200}
      />
      <MapControls
        key={resetToken}
        ref={controls}
        makeDefault
        target={[0, 0.2, 0]}
        enableRotate={false}
        enablePan={interactive}
        enableZoom={interactive}
        minZoom={12}
        maxZoom={100}
        screenSpacePanning={false}
        onChange={() => {
          if (controls.current) {
            const t = controls.current.target;
            const x = THREE.MathUtils.clamp(t.x, -5, 5),
              z = THREE.MathUtils.clamp(t.z, -4, 4);
            const dx = x - t.x,
              dz = z - t.z;
            controls.current.object.position.x += dx;
            controls.current.object.position.z += dz;
            t.x = x;
            t.z = z;
          }
        }}
      />
      <Suspense fallback={null}>
        <World
          key={
            simulation.settings.seed +
            "-" +
            simulation.settings.menu +
            "-" +
            simulation.settings.layout +
            "-" +
            simulation.settings.population
          }
          simulation={simulation}
          running={running}
          speed={speed}
          select={select}
          selected={selected}
          quality={quality}
        />
      </Suspense>
    </Canvas>
  );
}
