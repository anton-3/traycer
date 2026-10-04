import { describe, expect, it } from 'vitest'
import { CameraHeading, easeCamera } from './cameraMotion'

describe('camera motion', () => {
  it('accelerates to the midpoint and decelerates to a stop', () => {
    const steps = Array.from({ length: 11 }, (_, i) => easeCamera(i / 10))
    const speeds = steps.slice(1).map((value, i) => value - steps[i])
    expect(steps[0]).toBe(0)
    expect(steps[10]).toBe(1)
    for (let i = 1; i < 5; i++) expect(speeds[i]).toBeGreaterThan(speeds[i - 1])
    for (let i = 6; i < 10; i++) expect(speeds[i]).toBeLessThan(speeds[i - 1])
    expect(easeCamera(-1)).toBe(0)
    expect(easeCamera(2)).toBe(1)
  })

  it('turns across the angle boundary along the shortest arc', () => {
    const heading = new CameraHeading()
    heading.reset(Math.PI - 0.1)
    expect(heading.advance(-Math.PI + 0.1, 0.375)).toBeCloseTo(Math.PI)
    expect(heading.advance(-Math.PI + 0.1, 0.375)).toBeCloseTo(Math.PI + 0.1)
  })

  it('can retarget a turn without jumping to the new direction', () => {
    const heading = new CameraHeading()
    heading.reset(0)
    const current = heading.advance(Math.PI / 2, 0.3)
    expect(heading.advance(-Math.PI / 2, 0)).toBe(current)
    expect(heading.advance(-Math.PI / 2, 0.75)).toBeCloseTo(-Math.PI / 2)
  })
})
