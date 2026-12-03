import type { CrochetRound } from '../model/crochetTypes'
import { countRound, countStitch } from '../calculations/stitchCounter'
import { getCircularPosition } from './circularLayout'
import { normalizeAngle } from './angles'
export type Point = { x: number; y: number }
export type LoopPoint = Point & { id: string; stitchId: string }
export type Branch = { base: Point; tip: Point }
type AngleReference = { saved: number; live: number }

const angularDistance = (from: number, to: number) => {
  const d = normalizeAngle(to - from)
  return d > 360 - 1e-7 ? 0 : d
}

// Invert the same angular interpolation used by buildGeometry for unlinked
// chains. New elements must use saved coordinates, even after a layout update.
export function storedAngleForLive(references: AngleReference[], angle: number): number {
  const live = normalizeAngle(angle)
  if (!references.length) return live
  const sorted = [...references].sort((a,b) => a.live-b.live)
  if (sorted.length === 1) return normalizeAngle(sorted[0].saved + live - sorted[0].live)
  const index = sorted.findIndex(ref => ref.live > live)
  const i = index < 0 ? sorted.length : index
  const left = sorted[(i + sorted.length - 1) % sorted.length]
  const right = sorted[i % sorted.length]
  const span = angularDistance(left.live, right.live)
  if (span < 1e-7) return normalizeAngle(left.saved + live - left.live)
  return normalizeAngle(left.saved + angularDistance(left.live, live) / span * angularDistance(left.saved, right.saved))
}

// Derive all positions from the actual foundations; no stored anchor angle
// from a mixed-coordinate row may distort the requested arc.
export function planArcAngles(
  active: CrochetRound, selectedId: string, foundations: LoopPoint[],
  references: AngleReference[], count: number, skip: number, direction: number
): number[] | null {
  if (!Number.isInteger(count) || count < 1 || count > 20 ||
      !Number.isInteger(skip) || skip < 0 || skip + 1 >= foundations.length ||
      (direction !== 1 && direction !== -1)) return null
  const selected = active.stitches.find(s => s.id === selectedId && !s.slipTransition)
  if (!selected?.foundationIds?.length) return null
  const angleOf = (p: Point) => normalizeAngle(Math.atan2(p.y-300,p.x-300)*180/Math.PI)
  const ordered = [...foundations].sort((a,b) => angleOf(a)-angleOf(b))
  const n = ordered.length
  const ids = new Set(selected.foundationIds)
  const wrap = (i: number) => (i+n)%n
  const i = ordered.findIndex((p,j) => ids.has(p.id) && !ids.has(ordered[wrap(j+direction)].id))
  if (i < 0 || ordered.filter(p => ids.has(p.id)).length !== ids.size) return null
  const start = angleOf(ordered[i])
  let end = skip+1
  const occupied = new Set(active.stitches.filter(s=>s.id!==selectedId && !s.slipTransition).flatMap(s=>s.foundationIds ?? []))
  for (let k=1;k<end;k++) if (occupied.has(ordered[wrap(i+direction*k)].id)) { end=k; break }
  const span = angularDistance(0,direction*(angleOf(ordered[wrap(i+direction*end)])-start))
  if (span < 1e-7) return null
  return Array.from({length:count},(_,j) =>
    storedAngleForLive(references, start+direction*span*(j+1)/(count+1)))
}

const LOOP_SPACING = 36
const ROUND_SPACING = 65

// Reserve enough circumference for every row, but distribute the required
// radial growth evenly instead of stretching only the dense rows.
const MIN_LOOP_SPACING = 32

function radialPitch(rounds: CrochetRound[], innerRadius: number): number {
  return rounds.reduce((pitch, round, i) => Math.max(pitch,
    (countRound(round).stitchCount * LOOP_SPACING / (2 * Math.PI) - innerRadius) / (i + 1)), ROUND_SPACING)
}

export function adaptiveRounds(raw: CrochetRound[]): CrochetRound[] {
  if (!raw.length) return []
  const innerRadius = Math.max(75, raw[0].layout.positionCount * LOOP_SPACING / (2 * Math.PI))
  const pitch = radialPitch(raw, innerRadius)
  return raw.map((round, i) => ({ ...round, radius: innerRadius + i * pitch }))
}

export function buildGeometry(rounds: CrochetRound[]) {
  const loopsByRound = new Map<string, LoopPoint[]>()
  const branchesByStitch = new Map<string, Branch[]>()
  const allLoops = new Map<string, LoopPoint>()
  const angleReferencesByRound = new Map<string, AngleReference[]>()
  for (const [roundIndex, round] of rounds.entries()) {
    const loops: LoopPoint[] = []
    const targetRadius = rounds[roundIndex + 1]?.radius ?? Math.max(
      round.radius + (roundIndex > 0 ? round.radius - rounds[roundIndex - 1].radius : radialPitch(rounds, round.radius)),
      countRound(round).stitchCount * LOOP_SPACING / (2 * Math.PI))
    const groups = round.stitches.filter(s => !s.slipTransition).map(stitch => {
      const bases = (stitch.foundationIds ?? []).map(id => allLoops.get(id))
      const linked = bases.length > 0 && bases.every((base): base is LoopPoint => !!base)
      let angle = stitch.angle
      if (linked) {
        const dx = bases.reduce((sum, base) => sum + base!.x - 300, 0)
        const dy = bases.reduce((sum, base) => sum + base!.y - 300, 0)
        if (Math.hypot(dx, dy) > 0.001) angle = Math.atan2(dy, dx) * 180 / Math.PI
      }
      return { stitch, bases, linked, angle: normalizeAngle(angle), n: countStitch(stitch).stitchCount }
    })
    // Порядок определяется сохранёнными углами, а не результатом раскладки.
    // Арка — неделимый блок даже при переходе через 0 градусов.
    type Group = typeof groups[number]
    const blocks: { order: number; members: Group[] }[] = []
    const arcs = new Map<string, Group[]>()
    for (const g of groups) {
      if (g.stitch.kind === 'chain' && g.stitch.arcId) {
        const members = arcs.get(g.stitch.arcId) ?? []
        members.push(g); arcs.set(g.stitch.arcId, members)
      } else blocks.push({order: normalizeAngle(g.stitch.angle), members: [g]})
    }
    for (const members of arcs.values()) {
      members.sort((a,b) => normalizeAngle(a.stitch.angle)-normalizeAngle(b.stitch.angle))
      let cut = 0, gap = -1
      for (let i=0;i<members.length;i++) {
        const j=(i+1)%members.length
        const d=normalizeAngle(members[j].stitch.angle-members[i].stitch.angle)
        if(d>gap){gap=d;cut=j}
      }
      const ordered = [...members.slice(cut),...members.slice(0,cut)]
      const first=normalizeAngle(ordered[0].stitch.angle)
      const last=normalizeAngle(ordered[ordered.length-1].stitch.angle)
      const span=ordered.length === 1 ? 0 : normalizeAngle(last-first)
      blocks.push({order:normalizeAngle(first+span/2),members:ordered})
    }
    blocks.sort((a,b)=>a.order-b.order)
    // Saved angles may date from an older geometry. A newly added stitch
    // receives the live angle of its foundation. When these coordinate
    // systems disagree, sorting all stitches by saved angles can cross
    // the entire row, even though all foundation IDs are correct.
    const anchors = blocks.filter(b => b.members.some(g => g.linked))
    const arcDelta = angularDistance
    const winding = anchors.reduce((sum, b, i) =>
      sum + arcDelta(b.members[0].angle, anchors[(i + 1) % anchors.length].members[0].angle), 0)
    const mixedCoordinates = winding > 360 + 1e-5

    if (mixedCoordinates) {
      // Keep a coherent subset of the old coordinate system,
      // in creation order. Ignore subsequently inserted incompatible
      // anchors only when interpolating free chains, never when drawing
      // or attaching the anchored stitches themselves.
      const trusted: typeof anchors = []
      const byStitch = new Map(anchors.map(b => [b.members[0].stitch.id, b]))
      for (const g of groups) {
        const b = byStitch.get(g.stitch.id)
        if (!b) continue
        const index = trusted.findIndex(a => a.order > b.order)
        const i = index < 0 ? trusted.length : index
        if (trusted.length >= 2) {
          const left = trusted[(i + trusted.length - 1) % trusted.length]
          const right = trusted[i % trusted.length]
          const span = arcDelta(left.members[0].angle, right.members[0].angle)
          const delta = arcDelta(left.members[0].angle, b.members[0].angle)
          if (delta > span + 1e-5) continue
        }
        trusted.splice(i, 0, b)
      }
      angleReferencesByRound.set(round.id, trusted.map(b=>({saved:b.order,live:b.members[0].angle})))
      for (const b of blocks) {
        if (b.members.some(g => g.linked)) continue
        if (trusted.length >= 2) {
          const index = trusted.findIndex(a => a.order > b.order)
          const i = index < 0 ? trusted.length : index
          const left = trusted[(i + trusted.length - 1) % trusted.length]
          const right = trusted[i % trusted.length]
          const span = arcDelta(left.members[0].angle, right.members[0].angle)
          const originalSpan = arcDelta(left.order, right.order)
          for (const g of b.members) {
            const t = originalSpan > 0 ? Math.min(1, arcDelta(left.order, g.stitch.angle) / originalSpan) : 0.5
            g.angle = normalizeAngle(left.members[0].angle + span * t)
          }
        }
        const first = b.members[0].angle
        const last = b.members.at(-1)!.angle
        b.order = normalizeAngle(first + arcDelta(first, last) / 2)
      }
      for (const b of anchors) b.order = b.members[0].angle
      blocks.sort((a,b) => a.order - b.order)
    } else {
      angleReferencesByRound.set(round.id, anchors.map(b=>({saved:b.order,live:b.members[0].angle})))
      // For existing coherent rows retain their exact original layout.
      const anchored = blocks.map((b,i)=>b.members.some(g=>g.linked)?i:-1).filter(i=>i>=0)
      if(anchored.length>=2) {
        for(let k=0;k<anchored.length;k++) {
          const a=anchored[k], b=anchored[(k+1)%anchored.length]
          const left=blocks[a], right=blocks[b]
          const start=left.members[0].angle
          const span=normalizeAngle(right.members[0].angle-start)
          const originalSpan=normalizeAngle(right.order-left.order)
          for(let j=(a+1)%blocks.length;j!==b;j=(j+1)%blocks.length) {
            for(const g of blocks[j].members) {
              const t=originalSpan>0?Math.min(1,normalizeAngle(g.stitch.angle-left.order)/originalSpan):0.5
              g.angle=normalizeAngle(start+span*t)
            }
          }
        }
      }
    }
    const stableGroups=blocks.flatMap(b=>b.members)
    // Разрез окружности в самом широком промежутке между группами.
    let cut = 0, largestGap = -1, seam = 0, prefix = 0
    for (let i = 0; i < blocks.length; i++) {
      prefix += blocks[i].members.length
      const next = (i + 1) % blocks.length
      const gap = blocks[next].order + (next === 0 ? 360 : 0) - blocks[i].order
      if (gap > largestGap) {
        largestGap = gap
        cut = next === 0 ? 0 : prefix
        const last=blocks[i].members.at(-1)!.angle
        const first=blocks[next].members[0].angle
        seam=normalizeAngle(last+normalizeAngle(first-last)/2)
      }
    }
    const ordered = [...stableGroups.slice(cut), ...stableGroups.slice(0, cut)]
    const count = ordered.reduce((sum, g) => sum + g.n, 0)
    const step = Math.min(360 / Math.max(1,count), MIN_LOOP_SPACING / targetRadius * 180 / Math.PI)
    const desired = ordered.flatMap(g => Array.from({length:g.n}, (_,i) =>
      normalizeAngle(g.angle - seam) + (i - (g.n - 1)/2)*step))
    // Два прохода дают допустимые позиции без пересечения соседних групп.
    const forward: number[] = [], backward: number[] = []
    for (let i=0;i<count;i++) forward[i] = Math.min(360-step/2-(count-1-i)*step,
      Math.max(desired[i], i ? forward[i-1]+step : step/2))
    for (let i=count-1;i>=0;i--) backward[i] = Math.max(step/2+i*step,
      Math.min(desired[i], i===count-1 ? 360-step/2 : backward[i+1]-step))
    let offset = 0
    for (const {stitch,bases,linked,angle,n} of ordered) {
      const pointAt = (radius:number, delta:number) => getCircularPosition(300,300,radius,angle+delta/radius*180/Math.PI)
      const tips = Array.from({length:n}, (_,i) => getCircularPosition(300,300,targetRadius,
        seam+(forward[offset+i]+backward[offset+i])/2))
      offset += n
      if (stitch.kind !== 'chain' && stitch.kind !== 'slipStich' && tips.length) {
        const baseCount = stitch.operation?.type === 'decrease' ? stitch.operation.count : 1
        const source = linked && stitch.foundationArcId ? [pointAt(round.radius,0)] : linked ? bases as LoopPoint[] : Array.from({length:baseCount}, (_,i) => pointAt(round.radius,(i-(baseCount-1)/2)*14))
        branchesByStitch.set(stitch.id, stitch.operation?.type === 'decrease'
          ? source.map(base => ({base,tip:tips[0]})) : tips.map(tip => ({base:source[0],tip})))
      }
      tips.forEach((tip,i) => {
        const loop = {...tip,id:`${stitch.id}:${i}`,stitchId:stitch.id}
        loops.push(loop); allLoops.set(loop.id,loop)
      })
    }
    loopsByRound.set(round.id,loops)
  }
  return {loopsByRound,branchesByStitch,allLoops,angleReferencesByRound}
}

