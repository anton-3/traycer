import { useMemo } from 'react'
import * as THREE from 'three'
import { THEME } from './theme'

const PX_PER_UNIT = 128

interface SignProps {
  text: string
  width: number
  height: number
  position: [number, number, number]
  /** 0 faces +z, Math.PI / 2 faces +x. */
  rotationY?: number
  background?: string
  color?: string
  /** Optional colored dot before the text. */
  dot?: string
}

/** A board with text. Drawn to a canvas so it needs no font files or network. */
export function Sign({ text, width, height, position, rotationY = 0, background = THEME.slate, color = THEME.signText, dot }: SignProps) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * PX_PER_UNIT)
    canvas.height = Math.round(height * PX_PER_UNIT)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = background
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    let fontSize = canvas.height * 0.56
    const font = () => `600 ${fontSize}px system-ui, -apple-system, 'Segoe UI', sans-serif`
    ctx.font = font()
    const dotSize = dot ? fontSize * 0.7 : 0
    const gap = dot ? fontSize * 0.35 : 0
    const maxWidth = canvas.width * 0.9
    const measured = ctx.measureText(text).width + dotSize + gap
    if (measured > maxWidth) {
      fontSize *= maxWidth / measured
      ctx.font = font()
    }
    const textWidth = ctx.measureText(text).width
    const total = textWidth + (dot ? fontSize * 1.05 : 0)
    let x = (canvas.width - total) / 2
    if (dot) {
      ctx.fillStyle = dot
      ctx.beginPath()
      ctx.arc(x + fontSize * 0.35, canvas.height / 2, fontSize * 0.35, 0, Math.PI * 2)
      ctx.fill()
      x += fontSize * 1.05
    }
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.fillText(text, x, canvas.height / 2 + fontSize * 0.04)
    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    return tex
  }, [text, width, height, background, color, dot])

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, 0, -0.04]}>
        <boxGeometry args={[width + 0.08, height + 0.08, 0.08]} />
        <meshStandardMaterial color={background} />
      </mesh>
      <mesh position={[0, 0, 0.005]}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  )
}
