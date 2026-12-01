export function normalizeAngle(angle: number) {
  return ((angle % 360) + 360) % 360
}

