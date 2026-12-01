
export type SymbolOrientation =
  | 'upright'
  | 'radial'
  | 'tangential'

export type StitchKind =
  | 'chain'
  | 'singleCrochet'
  | 'halfDoubleCrochet'
  | 'doubleCrochet'
  | 'trebleCrochet'
  | 'slipStich'
  | 'custom'

// Прибавки и убавки применяются к столбикам,
// которые в обычном виде создают 1 петлю из 1 петли основания.
export type StitchOperation =
  | { type: 'single'; count: 1 }
  | { type: 'increase'; count: 2 | 3 | 4 | 5 }
  | { type: 'decrease'; count: 2 | 3 | 4 | 5 }

export type Stitch = {
  id: string
  kind: StitchKind
  symbol: string

  // Необязательное поле: отсутствие означает обычную петлю.
  operation?: StitchOperation

  // Подъём сохраняет тип заменяемого столбика (kind).
  liftChainCount?: number
  // Индекс заменённой ветви (с нуля); старые подъёмы используют 0.
  liftBranchIndex?: number
  repeatCopyOf?: string
  arcId?: string
  arcSkipped?: number

  // Идентификаторы конкретных созданных петель предыдущего ряда.
  foundationIds?: string[]
  foundationArcId?: string
  // Соединительная петля перехода вдоль основания ряда.
  slipTransition?: boolean

  // Угол расположения символа
  angle: number

  // Сколько элементов вязания обозначает символ
  stitchCount: number

  // Сколько петель основания используется
  foundationCount: number
}

export type RoundLift = {
  enabled: boolean
  chainCount: number

  // Заменяет ли подъём первый столбик
  replacesFirstStitch: boolean
}

export type RoundLayout = {
  positionCount: number
  startAngle: number
}

export type CrochetRound = {
  id: string
  number: number
  radius: number

  lift: RoundLift
  layout: RoundLayout

  stitches: Stitch[]
  // Исходная группа для будущих повторений.
  repeat?: Repeat
}

export type Repeat = {
  id: string
  stitchIds: string[]
  repeatCount: number
  spacing: number
  foundationWidth?: number
  direction?: number
}
