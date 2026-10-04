/** Smooth acceleration and deceleration, with zero velocity at both ends. */
export function easeCamera(t: number): number {
  const x = Math.max(0, Math.min(1, t))
  return x * x * x * (x * (x * 6 - 15) + 10)
}

export class CameraHeading {
  angle = 0
  private from = 0
  private to = 0
  private elapsed = 0

  reset(angle: number) {
    this.angle = this.from = this.to = angle
    this.elapsed = 0
  }

  advance(desired: number, delta: number): number {
    const change = Math.atan2(Math.sin(desired - this.to), Math.cos(desired - this.to))
    if (Math.abs(change) > 0.04) {
      this.from = this.angle
      this.to = this.angle + Math.atan2(Math.sin(desired - this.angle), Math.cos(desired - this.angle))
      this.elapsed = 0
    }
    this.elapsed += delta
    this.angle = this.from + (this.to - this.from) * easeCamera(this.elapsed / 0.75)
    return this.angle
  }
}

