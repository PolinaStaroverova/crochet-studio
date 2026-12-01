
import type {
  SymbolOrientation,
} from '../model/crochetTypes'

export type Point = {
  x: number
  y: number
}

export function getCircularPosition(
  centerX: number,
  centerY: number,
  radius: number,
  angle: number
): Point {
  const radians = (angle * Math.PI) / 180

  return {
    x: centerX + radius * Math.cos(radians),
    y: centerY + radius * Math.sin(radians),
  }
}

export function getPositionAngle(
  position: number,
  totalPositions: number,
  startAngle = -90
): number {
  if (totalPositions <= 0) {
    throw new Error('Количество позиций должно быть больше нуля')
  }

  return startAngle + (360 / totalPositions) * position
}

export function getSymbolRotation(
  angle: number,
  orientation: SymbolOrientation
): number {
  switch (orientation) {
    case 'upright':
      return 0

    case 'radial':
      return angle + 90

    case 'tangential':
      return angle + 180

    default:
      return 0
  }
}
