/** Bearing from point A to point B in degrees (0 = north, 90 = east). */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Unicode arrow character for a compass bearing. */
export function arrowChar(deg: number): string {
  if (deg >= 337.5 || deg < 22.5) return "↑";
  if (deg < 67.5) return "↗";
  if (deg < 112.5) return "→";
  if (deg < 157.5) return "↘";
  if (deg < 202.5) return "↓";
  if (deg < 247.5) return "↙";
  if (deg < 292.5) return "←";
  return "↖";
}
