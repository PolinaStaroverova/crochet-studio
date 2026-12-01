import type {
  CrochetRound,
  Stitch,
} from '../model/crochetTypes'

export type RoundStatistics = {
  symbolCount: number
  workedCount: number
  stitchCount: number
  foundationCount: number
}

// Подсчитываем одну операцию независимо от её будущего SVG-отображения.
export function countStitch(stitch: Stitch): {
  workedCount: number
  stitchCount: number
  foundationCount: number
} {
  if (stitch.slipTransition) return { workedCount: 1, stitchCount: 0, foundationCount: 0 }
  const operation = stitch.operation

  // Совместимость со старыми петлями, включая воздушные петли.
  if (!operation || operation.type === 'single') {
    return {
      workedCount: stitch.stitchCount,
      stitchCount: stitch.stitchCount,
      foundationCount: stitch.foundationCount,
    }
  }

  if (operation.type === 'increase') {
    return {
      workedCount: operation.count,
      stitchCount: operation.count,
      foundationCount: 1,
    }
  }

  return {
    workedCount: operation.count,
    stitchCount: 1,
    foundationCount: operation.count,
  }
}

export function countRound(round: CrochetRound): RoundStatistics {
  return round.stitches.reduce<RoundStatistics>(
    (total, stitch) => {
      const result = countStitch(stitch)

      return {
        symbolCount: total.symbolCount + 1,
        workedCount: total.workedCount + result.workedCount,
        stitchCount: total.stitchCount + result.stitchCount,
        foundationCount: total.foundationCount + result.foundationCount,
      }
    },
    { symbolCount: 0, workedCount: 0, stitchCount: 0, foundationCount: 0 }
  )
}
