import { describe, expect, it } from 'vitest';
import {
  computeWallPolygon,
  obbCorners,
  obbsOverlap,
  openingWorldEndpoints,
  planBounds,
  pointInPolygon,
  pointToSegmentDistance,
  pointsEqual,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  segmentIntersection,
  segmentLength,
  splitWallAtPoint,
} from '../src/engine/geometry';
import type { Opening, Point2D, WallSegment } from '../src/schema/plan';
import { STARTER_PLANS } from '../src/templates/presets';

describe('geometry primitives', () => {
  it('computes segmentLength and pointsEqual accurately', () => {
    expect(segmentLength([0, 0], [3, 4])).toBeCloseTo(5, 6);
    expect(pointsEqual([1.0, 2.0], [1.00005, 1.99998])).toBe(true);
    expect(pointsEqual([0, 0], [0.01, 0])).toBe(false);
  });

  it('computes pointToSegmentDistance on interior and clamped endpoints', () => {
    const mid = pointToSegmentDistance([5, 3], [0, 0], [10, 0]);
    expect(mid.distance).toBeCloseTo(3, 6);
    expect(mid.t).toBeCloseTo(0.5, 6);
    expect(mid.closest).toEqual([5, 0]);

    const past = pointToSegmentDistance([13, 4], [0, 0], [10, 0]);
    expect(past.distance).toBeCloseTo(5, 6);
    expect(past.t).toBe(1);
    expect(past.closest).toEqual([10, 0]);
  });

  it('computes segmentIntersection for crossing, non-crossing, and parallel segments', () => {
    expect(segmentIntersection([0, 0], [4, 4], [0, 4], [4, 0])).toEqual([2, 2]);
    expect(segmentIntersection([0, 0], [1, 0], [2, -1], [2, 1])).toBeNull();
    expect(segmentIntersection([0, 0], [4, 0], [0, 1], [4, 1])).toBeNull();
  });

  it('splits a wall cleanly at an interior point and rejects endpoints/far points', () => {
    const wall: WallSegment = {
      id: 'w1',
      start: [0, 0],
      end: [10, 0],
      thicknessM: 0.2,
      structural: true,
      exterior: true,
    };
    let seq = 0;
    const parts = splitWallAtPoint(wall, [4, 0.05], () => `s_${++seq}`);
    expect(parts).not.toBeNull();
    expect(parts![0].end).toEqual([4, 0]);
    expect(parts![1].start).toEqual([4, 0]);
    expect(segmentLength(parts![0].start, parts![0].end)).toBeCloseTo(4, 5);
    expect(segmentLength(parts![1].start, parts![1].end)).toBeCloseTo(6, 5);

    expect(splitWallAtPoint(wall, [0.01, 0])).toBeNull();
    expect(splitWallAtPoint(wall, [5, 2])).toBeNull();
  });

  it('computes polygonArea, polygonCentroid, polygonBounds, and pointInPolygon', () => {
    const rect: Point2D[] = [[0, 0], [6, 0], [6, 4], [0, 4]];
    expect(polygonArea(rect)).toBeCloseTo(24, 6);
    expect(polygonCentroid(rect)).toEqual([3, 2]);
    expect(polygonBounds(rect)).toEqual({
      minX: 0,
      minY: 0,
      maxX: 6,
      maxY: 4,
      width: 6,
      height: 4,
    });
    expect(pointInPolygon([3, 2], rect)).toBe(true);
    expect(pointInPolygon([0, 2], rect)).toBe(true); // boundary counts as inside
    expect(pointInPolygon([7, 2], rect)).toBe(false);
  });

  it('computes rotated obbCorners and SAT obbsOverlap accurately', () => {
    const boxA = obbCorners({ x: 0, y: 0, widthM: 2, depthM: 1, rotationDeg: 0 });
    const boxB = obbCorners({ x: 1.5, y: 0, widthM: 2, depthM: 1, rotationDeg: 0 });
    const boxC = obbCorners({ x: 2.0, y: 0, widthM: 2, depthM: 1, rotationDeg: 0 }); // touching edge
    const boxD = obbCorners({ x: 0, y: 1.2, widthM: 2, depthM: 1, rotationDeg: 45 });

    expect(obbsOverlap(boxA, boxB)).toBe(true);
    expect(obbsOverlap(boxA, boxC)).toBe(false);
    expect(obbsOverlap(boxA, boxD)).toBe(true);
  });

  it('computes openingWorldEndpoints, computeWallPolygon, and planBounds', () => {
    const wall: WallSegment = {
      id: 'w1',
      start: [0, 0],
      end: [6, 0],
      thicknessM: 0.2,
      structural: true,
      exterior: true,
    };
    const opening: Opening = {
      id: 'op1',
      wallId: 'w1',
      kind: 'window',
      offsetM: 1.5,
      widthM: 2.0,
      heightM: 1.4,
      sillHeightM: 0.9,
      swing: 'none',
      openRatio: 0,
    };

    const ep = openingWorldEndpoints(wall, opening);
    expect(ep.start).toEqual([1.5, 0]);
    expect(ep.end).toEqual([3.5, 0]);
    expect(ep.center).toEqual([2.5, 0]);

    const poly = computeWallPolygon(wall);
    expect(poly.length).toBe(4);
    expect(polygonArea(poly)).toBeCloseTo(6 * 0.2, 5);

    const bounds = planBounds(STARTER_PLANS[0]!);
    expect(bounds.width).toBeCloseTo(10, 1);
    expect(bounds.height).toBeCloseTo(10, 1);
  });
});
