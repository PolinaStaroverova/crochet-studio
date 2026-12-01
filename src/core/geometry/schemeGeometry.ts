import type { CrochetRound } from '../model/crochetTypes'
import { countRound, countStitch } from '../calculations/stitchCounter'
import { getCircularPosition } from './circularLayout'
import { normalizeAngle } from './angles'
export type Point = { x: number; y: number }
export type LoopPoint = Point & { id: string; stitchId: string }
export type Branch = { base: Point; tip: Point }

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
    // Переносим свободные ВП вместе с соседними привязанными столбиками.
    const anchored=blocks.map((b,i)=>b.members.some(g=>g.linked)?i:-1).filter(i=>i>=0)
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
  return {loopsByRound,branchesByStitch,allLoops}
}

