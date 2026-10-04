import { describe, expect, it } from 'vitest';
import { advance, createState, navigation, worldFor } from '@traycer/sim-core';
import { segmentIntersectsRect, stanchionFootprint, type Vec2 } from '../../packages/sim-core/src/layout';

describe('serving barrier navigation', () => {
  it('routes from every food station to every seat around the tape and posts', () => {
    const state = createState('barrier', { population: 1 });
    const world = worldFor(state.config), nav = navigation(state.config);
    const barrier = stanchionFootprint(state.config.layout.stanchions);
    for (const station of world.stations) {
      for (const seat of world.seats) {
        let previous: Vec2 = station;
        const path = nav.findPath(station, seat);
        expect(path.at(-1)).toMatchObject({ x: seat.x, z: seat.z });
        for (const point of path) {
          expect(segmentIntersectsRect(previous, point, barrier)).toBe(false);
          previous = point;
        }
      }
    }
  });

  it('repairs an existing direct route before the student walks through the barrier', () => {
    const state = createState('saved-route', { population: 1, socialProbability: 0 });
    advance(state, 50);
    const student = Object.values(state.students)[0], world = worldFor(state.config);
    const station = world.stations.at(-1)!, seat = world.seats[0];
    student.position = { x: station.x, z: station.z };
    student.phase = 'walking_to_seat';
    student.activity = 'walking';
    student.seatId = seat.id;
    student.path = [{ x: seat.x, z: seat.z }];
    student.socialAt = state.time + 100000;
    const revision = student.motionRevision;
    advance(state, 50);
    expect(student.motionRevision).toBe(revision + 1);
    expect(student.path.length).toBeGreaterThan(1);
    let previous = student.position;
    for (const point of student.path) {
      expect(segmentIntersectsRect(previous, point, stanchionFootprint(state.config.layout.stanchions))).toBe(false);
      previous = point;
    }
  });
});
