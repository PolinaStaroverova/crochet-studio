import type { CrochetRound, Stitch } from '../model/crochetTypes'
import { countStitch } from '../calculations/stitchCounter'
import { normalizeAngle } from '../geometry/angles'
import { adaptiveRounds, buildGeometry, storedAngleForLive } from '../geometry/schemeGeometry'
import type { LoopPoint, Point } from '../geometry/schemeGeometry'

export type Fragment = {
  sourceNumber: number
  stitches: Stitch[]
  bases: LoopPoint[]
  // Capture the actual rendered output of the selected elements, not only their saved angles.
  loops: LoopPoint[]
}
type AngleReferences = Parameters<typeof storedAngleForLive>[0]
type Result = { ok: true; stitches: Stitch[] } | { ok: false; message: string }

const angleOf = (p: Point) => normalizeAngle(Math.atan2(p.y - 300, p.x - 300) * 180 / Math.PI)
const centerAngle = (points: Point[]) => angleOf({
  x: 300 + points.reduce((sum,p)=>sum+p.x-300,0),
  y: 300 + points.reduce((sum,p)=>sum+p.y-300,0),
})
const mod = (i: number, n: number) => ((i % n) + n) % n
const order = (points: LoopPoint[]) => [...points].sort((a,b)=>normalizeAngle(angleOf(a)+90)-normalizeAngle(angleOf(b)+90))
const fail = (message: string): {ok:false;message:string} => ({ok:false,message})

function outputOrder(loops: LoopPoint[], ids: Set<string>): string[] {
  return [...new Set(order(loops).filter(p=>ids.has(p.stitchId)).map(p=>p.stitchId))]
}
function sameCircularOrder(a: string[], b: string[]) {
  if (a.length!==b.length) return false
  if (!a.length) return true
  const start=b.indexOf(a[0])
  return start>=0 && a.every((id,i)=>id===b[(start+i)%b.length])
}

export function planFragmentTransfer(
  fragment: Fragment, rounds: CrochetRound[], activeId: string,
  targetBases: LoopPoint[], targetId: string, references: AngleReferences,
  makeId: () => string = () => crypto.randomUUID(),
): Result {
  const activeIndex=rounds.findIndex(r=>r.id===activeId)
  if(activeIndex<1) return fail('Для вставки нужен ряд с основанием.')
  const active=rounds[activeIndex], previous=rounds[activeIndex-1]
  const old=order(fragment.bases), next=order(targetBases)
  const oldIndex=new Map(old.map((p,i)=>[p.id,i]))
  const targetIndex=next.findIndex(p=>p.id===targetId)
  const sourceIds=[...new Set(fragment.stitches.flatMap(s=>s.foundationIds??[]))]
  const indices=sourceIds.map(id=>oldIndex.get(id)??-1).sort((a,b)=>a-b)
  if(!indices.length || indices.some(i=>i<0) || !next.length || targetIndex<0) return fail('Не найдены основания фрагмента.')
  let anchor=indices[0], gap=-1
  for(let i=0;i<indices.length;i++){
    const j=(i+1)%indices.length
    const distance=indices[j]+(j===0?old.length:0)-indices[i]
    if(distance>gap){gap=distance;anchor=indices[j]}
  }
  if(old.length-gap+1>next.length) return fail('Недостаточно петель основания.')
  const map=new Map(sourceIds.map(id=>[id,next[mod(targetIndex+mod(oldIndex.get(id)!-anchor,old.length),next.length)]]))
  const used=new Set(active.stitches.filter(s=>!s.slipTransition).flatMap(s=>s.foundationIds??[]))
  if([...map.values()].some(p=>used.has(p.id))) return fail('Часть основания уже занята. Выбери другое начало.')

  const planned = mapFragmentStitches(fragment, active, previous, next, map, references, makeId)
  if (!planned.ok) return planned
  const {stitches:copies,copyIds}=planned

  // Dry run the real layout before committing. If a legacy coordinate conflict
  // would reorder the copied symbols, refuse to insert rather than corrupt the pattern.
  const candidate=rounds.map(r=>r.id===activeId?{...r,stitches:[...r.stitches,...copies]}:r)
  const layout=buildGeometry(adaptiveRounds(candidate))
  const expected=outputOrder(fragment.loops,new Set(fragment.stitches.map(s=>s.id))).map(id=>copyIds.get(id)!)
  const actual=outputOrder(layout.loopsByRound.get(activeId)??[],new Set(copies.map(s=>s.id)))
  if(!sameCircularOrder(expected,actual)) return fail('Вставка изменила бы порядок петель. Выбери другое начало или проверь выделение.')
  return {ok:true,stitches:copies}
}

type MappedResult = {ok:true;stitches:Stitch[];copyIds:Map<string,string>} | {ok:false;message:string}
function mapFragmentStitches(
  fragment: Fragment, active: CrochetRound, previous: CrochetRound,
  next: LoopPoint[], map: Map<string,LoopPoint>, references: AngleReferences,
  makeId: () => string,
): MappedResult {
  const old=fragment.bases
  const sourcePoints=new Map<string,LoopPoint[]>()
  for(const p of fragment.loops){
    const group=sourcePoints.get(p.stitchId)??[]
    group.push(p);sourcePoints.set(p.stitchId,group)
  }
  const sourceAngles=new Map([...sourcePoints].map(([id,points])=>[id,centerAngle(points)]))
  // The source anchor is the *visible* group of tips. The destination anchor
  // is the actual mapped foundation. This preserves the order on both sides
  // of an arc even if one of the source's stored angles is from an old layout.
  const anchors=fragment.stitches.filter(s=>!s.slipTransition && s.foundationIds?.length && sourceAngles.has(s.id)).map(s=>({
    old:sourceAngles.get(s.id)!,
    next:centerAngle(s.foundationIds!.map(id=>map.get(id)!)),
  })).sort((a,b)=>a.old-b.old)
  if(!anchors.length) return fail('Не удалось определить расположение петель фрагмента.')
  function mappedAngle(angle:number) {
    if(anchors.length===1){
      const offset=normalizeAngle(angle-anchors[0].old+180)-180
      return normalizeAngle(anchors[0].next+offset*old.length/next.length)
    }
    const i=anchors.findIndex(a=>a.old>angle)
    const right=anchors[i<0?0:i],left=anchors[mod((i<0?anchors.length:i)-1,anchors.length)]
    const span=normalizeAngle(right.old-left.old)
    return normalizeAngle(left.next+(span?normalizeAngle(angle-left.old)/span:0)*normalizeAngle(right.next-left.next))
  }
  const arcByStitch=new Map(previous.stitches.map(s=>[s.id,s.arcId]))
  const arcOf=(p:LoopPoint)=>arcByStitch.get(p.stitchId)
  const arcMap=new Map<string,string>()
  const copies:Stitch[]=[]
  const copyIds=new Map<string,string>()
  for(const st of fragment.stitches){
    const mapped=(st.foundationIds??[]).map(id=>map.get(id)!)
    if(countStitch(st).foundationCount>0 && !mapped.length) return fail('У элемента отсутствует основание.')
    let foundationArcId:string|undefined
    if(st.foundationArcId){
      foundationArcId=mapped[0]?arcOf(mapped[0]):undefined
      if(!foundationArcId || mapped.some(p=>arcOf(p)!==foundationArcId) || next.filter(p=>arcOf(p)===foundationArcId).length!==mapped.length) return fail('На новом основании нет подходящей целой арки.')
    }
    if(st.slipTransition && active.stitches.some(x=>x.slipTransition && x.foundationIds?.some(id=>mapped.some(p=>p.id===id)))) return fail('Переход уже существует.')
    if(st.arcId && !arcMap.has(st.arcId)) arcMap.set(st.arcId,makeId())
    const sourceAngle=sourceAngles.get(st.id)
    if(!mapped.length && sourceAngle===undefined) return fail('Не найдено фактическое положение элемента.')
    const live=mapped.length?centerAngle(mapped):mappedAngle(sourceAngle!)
    const id=makeId();copyIds.set(st.id,id)
    copies.push({...st,id,angle:storedAngleForLive(references,live),foundationIds:st.foundationIds?mapped.map(p=>p.id):undefined,foundationArcId,arcId:st.arcId?arcMap.get(st.arcId):undefined,repeatCopyOf:undefined,liftChainCount:undefined,liftBranchIndex:undefined})
  }

  return {ok:true,stitches:copies,copyIds}
}

// Duplicate by shifting *foundation indices*, not by rotating saved angles.
// Each repeat uses the same position mapping as fragment transfer.
export function planRepeatCopies(
  rounds: CrochetRound[], activeId: string, targetBases: LoopPoint[], sourceLoops: LoopPoint[],
  references: AngleReferences, width: number, total: number, direction: number,
  makeId: () => string = () => crypto.randomUUID(),
): Result {
  const idx=rounds.findIndex(r=>r.id===activeId)
  if(idx<1) return fail('Для раппорта нужен ряд с основанием.')
  const active=rounds[idx], previous=rounds[idx-1]
  const source=active.stitches.filter(s=>active.repeat?.stitchIds.includes(s.id)&&!s.slipTransition)
  if(!source.length || source.some(s=>s.repeatCopyOf) || active.stitches.some(s=>s.repeatCopyOf)) return fail('Копии уже существуют или исходный раппорт пуст.')
  if(!Number.isInteger(total)||total<2||total>100||!Number.isInteger(width)||width<1||width*total>targetBases.length||![1,-1].includes(direction)) return fail('Недостаточно петель основания или неверные параметры раппорта.')
  const ordered=order(targetBases), n=ordered.length
  const indices=new Map(ordered.map((p,i)=>[p.id,i]))
  const ids=[...new Set(source.flatMap(s=>s.foundationIds??[]))]
  if(!ids.length||ids.some(id=>!indices.has(id))) return fail('Выбери раппорт с корректно привязанным основанием.')
  const sourceIndices=ids.map(id=>indices.get(id)!)
  if(!sourceIndices.some(start=>sourceIndices.every(i=>mod(direction*(i-start),n)<width))) return fail('Основания исходного раппорта не помещаются в указанную ширину.')
  if(source.some(st=>st.arcId&&active.stitches.some(other=>other.arcId===st.arcId&&!source.includes(other)))) return fail('Выдели каждую арку раппорта целиком.')
  const allocated=new Set(active.stitches.filter(s=>!s.slipTransition).flatMap(s=>s.foundationIds??[]))
  const fragment: Fragment={sourceNumber:active.number,stitches:source,bases:targetBases,loops:sourceLoops}
  const allCopies:Stitch[]=[]
  const groups:Map<string,string>[]=[]
  for(let k=1;k<total;k++){
    const map=new Map<string,LoopPoint>()
    for(const id of ids){
      const target=ordered[mod(indices.get(id)!+direction*k*width,n)]
      if(allocated.has(target.id)) return fail(`Повтор ${k+1}: основание уже занято.`)
      map.set(id,target);allocated.add(target.id)
    }
    const result=mapFragmentStitches(fragment,active,previous,ordered,map,references,makeId)
    if(!result.ok) return result
    const byCopyId=new Map([...result.copyIds].map(([original,copy])=>[copy,original]))
    allCopies.push(...result.stitches.map(s=>({...s,repeatCopyOf:byCopyId.get(s.id)})))
    groups.push(result.copyIds)
  }

  const candidate=rounds.map(r=>r.id===activeId?{...r,stitches:[...r.stitches,...allCopies]}:r)
  const layout=buildGeometry(adaptiveRounds(candidate))
  const sourceSet=new Set(source.map(s=>s.id))
  const actualSourceOrder=outputOrder(sourceLoops,sourceSet)
  // Start in the largest gap of the original fragment so each repeat is
  // compared as one consecutive block, including when it crosses zero.
  const points=order(sourceLoops).filter(p=>sourceSet.has(p.stitchId))
  let largest=-1,start=0
  for(let i=0;i<points.length;i++){
    const next=(i+1)%points.length
    const gap=normalizeAngle(angleOf(points[next])-angleOf(points[i]))
    if(gap>largest){largest=gap;start=next}
  }
  const first=actualSourceOrder.indexOf(points[start]?.stitchId)
  if(first<0)return fail('Не найдено расположение исходного раппорта.')
  const sourceOrder=[...actualSourceOrder.slice(first),...actualSourceOrder.slice(0,first)]
  const copiesInOrder=(direction===1?groups:[...groups].reverse()).flatMap(group=>sourceOrder.map(id=>group.get(id)!))
  const expected=[...sourceOrder,...copiesInOrder]
  const actual=outputOrder(layout.loopsByRound.get(activeId)??[],new Set([...source.map(s=>s.id),...allCopies.map(s=>s.id)]))
  if(!sameCircularOrder(expected,actual)) return fail('Дублирование изменило бы порядок петель. Проверь выделение или ширину раппорта.')
  return {ok:true,stitches:allCopies}
}
