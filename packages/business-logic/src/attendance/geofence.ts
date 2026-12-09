/**
 * Geofence check (CALCULATIONS §4.2): a check-in is inside when the haversine distance from the
 * fence's centre is at most `radius + min(reportedAccuracy, accuracyAllowance)`.
 */

/** Mean Earth radius (IUGG), metres. */
const EARTH_RADIUS_M = 6_371_008.8;

export type GeoPoint = { latitude: number; longitude: number };

export type Fence = GeoPoint & { id: string; radiusM: number; accuracyAllowanceM: number };

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two points, in metres. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type FenceCheck =
  | { inside: true; fenceId: string; distanceM: number }
  | { inside: false; nearestFenceId: string | null; distanceM: number | null };

/**
 * The first fence the point is inside, else the nearest one. A missing or negative accuracy
 * gets no allowance (the device didn't say how precise it was).
 */
export function checkFences(point: GeoPoint, accuracyM: number | null, fences: readonly Fence[]): FenceCheck {
  const accuracy = accuracyM !== null && accuracyM >= 0 ? accuracyM : 0;
  let nearest: { id: string; d: number } | null = null;
  for (const fence of fences) {
    const d = distanceMeters(point, fence);
    if (d <= fence.radiusM + Math.min(accuracy, fence.accuracyAllowanceM)) {
      return { inside: true, fenceId: fence.id, distanceM: Math.round(d) };
    }
    if (!nearest || d < nearest.d) nearest = { id: fence.id, d };
  }
  return { inside: false, nearestFenceId: nearest?.id ?? null, distanceM: nearest ? Math.round(nearest.d) : null };
}
