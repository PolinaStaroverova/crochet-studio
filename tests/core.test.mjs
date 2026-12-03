import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// Node 24 loads TypeScript natively. Resolve the extensionless local imports
// used by Vite without adding test-only packages or copying production code.
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      try { return nextResolve(specifier, context) }
      catch (error) {
        if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
        return nextResolve(specifier + '.ts', context)
      }
    }
    return nextResolve(specifier, context)
  },
})
const { normalizeAngle } = await import('../src/core/geometry/angles.ts')
const { adaptiveRounds, buildGeometry, storedAngleForLive, planArcAngles } = await import('../src/core/geometry/schemeGeometry.ts')
const { countStitch, countRound } = await import('../src/core/calculations/stitchCounter.ts')
const { validateScheme, parseFile } = await import('../src/core/model/schemeStorage.ts')
const { planFragmentTransfer, planRepeatCopies } = await import('../src/core/operations/fragmentTransfer.ts')
hook.deregister()

const chain = (id, angle, extra = {}) => ({ id, kind: 'chain', symbol: '○', angle, stitchCount: 1, foundationCount: 0, ...extra })
const dc = (id, angle, ids, extra = {}) => ({ id, kind: 'doubleCrochet', symbol: 'T', angle, stitchCount: 1, foundationCount: 1, foundationIds: ids, ...extra })
const round = (number, stitches, positions = 0) => ({
  id: 'row-' + number, number, radius: 75 + 65*(number-1),
  lift: { enabled: true, chainCount: 3, replacesFirstStitch: true },
  layout: { positionCount: positions, startAngle: -90 }, stitches,
})
const scheme = rounds => ({ rounds, activeRoundId: rounds.at(-1).id, orientation: 'radial', zoom: 100 })
const geom = rounds => buildGeometry(adaptiveRounds(rounds))
const angleOf = p => normalizeAngle(Math.atan2(p.y-300,p.x-300)*180/Math.PI)
const distance = (a,b) => Math.abs(((a-b+540)%360)-180)
const assertAngle = (actual, expected, max = 1e-6) =>
  assert.ok(distance(actual, expected) <= max, `actual ${actual}, expected ${expected}, tolerance ${max}`)
const pointDistance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y)

function denseBase(n=120) {
  return round(1, Array.from({length:n}, (_,i)=>chain('base-'+i, i*360/n)), n)
}

// Entirely synthetic: old anchors were saved with a 20-degree rotation,
// then a new stitch was saved in live coordinates by an earlier release.
function mixedRow() {
  const base=denseBase()
  const old=[80,85,90,95].map(i=>dc('old-'+i,i*3-20,['base-'+i+':0']))
  const existing=round(2,[...old,chain('old-arc', 237,{arcId:'arc-old',arcSkipped:2})])
  const inserted=dc('new-anchor', 246,['base-82:0'])
  return {base, existing, inserted, mixed:{...existing,stitches:[...existing.stitches,inserted]}}
}

test('angles normalize across zero and multiple turns',()=>{
  assert.equal(normalizeAngle(-1),359)
  assert.equal(normalizeAngle(720),0)
  assert.equal(normalizeAngle(-450),270)
})

test('ordinary, increase/decrease (2–5), and slip transition counts',()=>{
  assert.deepEqual(countStitch(dc('normal',0,[])),{workedCount:1,stitchCount:1,foundationCount:1})
  assert.deepEqual(countStitch(chain('vp',0)),{workedCount:1,stitchCount:1,foundationCount:0})
  for(const count of [2,3,4,5]){
    assert.deepEqual(countStitch(dc('inc',0,[],{operation:{type:'increase',count}})),{workedCount:count,stitchCount:count,foundationCount:1})
    assert.deepEqual(countStitch(dc('dec',0,[],{operation:{type:'decrease',count}})),{workedCount:count,stitchCount:1,foundationCount:count})
  }
  assert.deepEqual(countStitch(dc('slip',0,[],{slipTransition:true})),{workedCount:1,stitchCount:0,foundationCount:0})
  assert.equal(countRound(round(1,[chain('vp',0),dc('inc',30,[],{operation:{type:'increase',count:3}})])).stitchCount,4)
})

test('increase and decrease preserve exact foundation links and output counts',()=>{
  const base=denseBase(24)
  const next=round(2,[
    dc('inc',0,['base-0:0'],{operation:{type:'increase',count:3}}),
    dc('dec',45,['base-2:0','base-3:0','base-4:0'],{operation:{type:'decrease',count:3}}),
    dc('lift',90,['base-6:0'],{liftChainCount:3}),
    dc('slip',105,['base-7:0'],{slipTransition:true}),
  ])
  const g=geom([base,next])
  assert.equal(g.loopsByRound.get(next.id).length,5)
  for(const branch of g.branchesByStitch.get('inc')) assert.deepEqual(branch.base,g.allLoops.get('base-0:0'))
  const dec=g.branchesByStitch.get('dec')
  assert.equal(dec.length,3)
  dec.forEach((branch,i)=>{
    assert.deepEqual(branch.base,g.allLoops.get('base-'+(i+2)+':0'))
    assert.deepEqual(branch.tip,dec[0].tip)
  })
  assert.equal(g.allLoops.has('slip:0'),false)
  assert.ok(g.allLoops.has('lift:0'))
})

test('inserting a live-angle anchor into older coordinates does not cross the row',()=>{
  const {base,existing,mixed,inserted}=mixedRow()
  const before=geom([base,existing]), after=geom([base,mixed])
  assert.deepEqual(after.loopsByRound.get(base.id),before.loopsByRound.get(base.id))
  for(const st of mixed.stitches.filter(s=>s.foundationIds?.length)){
    const b=after.branchesByStitch.get(st.id)[0]
    assert.deepEqual(b.base,after.allLoops.get(st.foundationIds[0]))
    assert.ok(distance(angleOf(b.base),angleOf(b.tip)) < 5,st.id)
  }
  const anchor=after.allLoops.get(inserted.id+':0')
  assertAngle(angleOf(anchor),246,3)
  const arc=after.allLoops.get('old-arc:0')
  assertAngle(angleOf(arc),257,5)
})

test('stored/live round-trip with nonuniform spacing, including seam',()=>{
  const refs=[{saved:350,live:10},{saved:40,live:90},{saved:180,live:200}]
  assertAngle(storedAngleForLive(refs,10),350)
  assertAngle(storedAngleForLive(refs,50),15)
  assertAngle(storedAngleForLive(refs,145),110)
  assertAngle(storedAngleForLive(refs,285),265)
})

test('arc after inserted anchor stays in the selected local sector, both directions',()=>{
  const {base,mixed,inserted}=mixedRow()
  const g=geom([base,mixed]), foundations=g.loopsByRound.get(base.id)
  for(const direction of [-1,1]){
    const angles=planArcAngles(mixed,inserted.id,foundations,g.angleReferencesByRound.get(mixed.id),1,3,direction)
    assert.equal(angles.length,1)
    const next={...mixed,stitches:[...mixed.stitches,chain('new-arc',angles[0],{arcId:'new',arcSkipped:3})]}
    const result=geom([base,next])
    assert.deepEqual(result.loopsByRound.get(base.id),foundations)
    assert.equal(result.loopsByRound.get(next.id).length,g.loopsByRound.get(mixed.id).length+1)
    const arcAngle=angleOf(result.allLoops.get('new-arc:0'))
    assert.ok(distance(arcAngle,246)<10, `arc at ${arcAngle}`)
    assert.ok(normalizeAngle(direction*(arcAngle-246)) < 15, `wrong direction: ${arcAngle}`)
  }
})

test('multi-chain arc crosses zero without placing chains on opposite side of ring',()=>{
  const base=denseBase()
  const next=round(2,[dc('a',354,['base-118:0']),dc('b',30,['base-10:0']),dc('c',180,['base-60:0'])])
  const g=geom([base,next])
  const angles=planArcAngles(next,'a',g.loopsByRound.get(base.id),g.angleReferencesByRound.get(next.id),3,3,1)
  assert.equal(angles.length,3)
  const updated={...next,stitches:[...next.stitches,...angles.map((a,i)=>chain('vp-'+i,a,{arcId:'seam',arcSkipped:i===0?3:0}))]}
  const result=geom([base,updated])
  for(let i=0;i<3;i++) assert.ok(distance(angleOf(result.allLoops.get('vp-'+i+':0')),0)<10)
  const order=result.loopsByRound.get(next.id).map(p=>p.stitchId)
  const first=order.indexOf('vp-0')
  assert.equal(order[(first+1)%order.length],'vp-1')
  assert.equal(order[(first+2)%order.length],'vp-2')
})

test('invalid arc direction, counts and missing anchor are rejected',()=>{
  const {base,mixed}=mixedRow()
  const g=geom([base,mixed]), args=[mixed,'new-anchor',g.loopsByRound.get(base.id),g.angleReferencesByRound.get(mixed.id)]
  for(const [count,skip,dir] of [[0,3,1],[21,3,1],[1,-1,1],[1,119,1],[1,3,0]]) assert.equal(planArcAngles(...args,count,skip,dir),null)
  assert.equal(planArcAngles(mixed,'missing',args[2],args[3],1,3,1),null)
})

test('JSON roundtrip preserves links and calculated geometry',()=>{
  const {base,mixed}=mixedRow(), original=scheme([base,mixed])
  const parsed=parseFile(JSON.stringify({format:'crochet-studio',version:1,name:'Synthetic test',scheme:original}),'fallback')
  assert.deepEqual(parsed.scheme,original)
  assert.deepEqual(geom(parsed.scheme.rounds),geom(original.rounds))
  assert.deepEqual(parseFile(JSON.stringify(original),'legacy').scheme,original)
  assert.throws(()=>validateScheme({...original,activeRoundId:'missing'}))
  const duplicate=structuredClone(original)
  duplicate.rounds[1].stitches[0].id=duplicate.rounds[0].stitches[0].id
  assert.throws(()=>validateScheme(duplicate))
})

test('100-row synthetic scheme: geometry deterministic, finite, all expected loops present',()=>{
  const rows=[denseBase(120)]
  for(let i=2;i<=100;i++) rows.push(round(i,Array.from({length:120},(_,j)=>dc('r'+i+'-'+j,j*3,[(i===2?'base-':'r'+(i-1)+'-')+j+':0']))))
  const before=structuredClone(rows), first=geom(rows), second=geom(rows)
  assert.deepEqual(rows,before)
  assert.deepEqual(first,second)
  assert.equal(first.allLoops.size,12000)
  for(const p of first.allLoops.values()) assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.y))
  for(const row of rows.slice(1)) for(const st of row.stitches){
    const branch=first.branchesByStitch.get(st.id)[0]
    assert.equal(pointDistance(branch.base,first.allLoops.get(st.foundationIds[0])),0)
    assert.ok(distance(angleOf(branch.base),angleOf(branch.tip))<1)
  }
})

// Known issues: executable examples document the gaps rather than treating
// them as successful checks. Remove the TODO only with the corresponding fix.
test('arc with a single displaced anchor uses its visible location', {todo:'Coordinate model does not yet interpolate free chains with one reference'},()=>{
  const base=denseBase()
  const active=round(2,[dc('anchor',180,['base-0:0'])])
  const g=geom([base,active])
  const angles=planArcAngles(active,'anchor',g.loopsByRound.get(base.id),g.angleReferencesByRound.get(active.id),1,3,1)
  const next={...active,stitches:[...active.stitches,chain('arc',angles[0],{arcId:'one',arcSkipped:3})]}
  assertAngle(angleOf(geom([base,next]).allLoops.get('arc:0')),6,3)
})

test('import reports a dangling foundation reference', {todo:'Add separate compatibility-safe relationship validation before changing import behavior'},()=>{
  const base=denseBase()
  const active=round(2,[dc('anchor',0,['missing:0'])])
  assert.throws(()=>validateScheme(scheme([base,active])))
})

test('under-arc attachment keeps the entire foundation arc and consistent branch counts',()=>{
  const base=round(1,[
    chain('c1',10,{arcId:'foundation'}),chain('c2',20,{arcId:'foundation'}),chain('c3',30,{arcId:'foundation'}),
    ...Array.from({length:17},(_,i)=>chain('b'+i,45+i*18)),
  ],20)
  const next=round(2,[dc('under',20,['c1:0','c2:0','c3:0'],{foundationArcId:'foundation',operation:{type:'increase',count:3}})])
  const g=geom([base,next])
  const branches=g.branchesByStitch.get('under')
  assert.equal(branches.length,3)
  for(const branch of branches) assert.deepEqual(branch.base,branches[0].base)
  assertAngle(angleOf(branches[0].base),20,3)
  assert.equal(g.loopsByRound.get(next.id).length,3)
  assert.deepEqual(validateScheme(scheme([base,next])).rounds[1].stitches[0].foundationIds,['c1:0','c2:0','c3:0'])
})

function fragmentFixture() {
  const n=672, base=denseBase(n), step=360/n
  // This fixture reproduces the exact legacy 2–3–4 sequence.
  const ids=[100,101,102,107,108,109]
  const stitches=ids.map(i=>dc('source-'+i,i*step+(i===109?0:3),['base-'+i+':0']))
  stitches.push(...[103,104,105].map((i,j)=>chain('source-vp-'+j,i*step+3,{arcId:'source-arc',arcSkipped:j===0?4:0})))
  const source=round(2,stitches)
  const g=geom([base,source])
  const fragment={sourceNumber:2,stitches,bases:g.loopsByRound.get(base.id),loops:g.loopsByRound.get(source.id)}
  return {base,source,g,fragment}
}
const renderedKinds=(g,row,stitches)=>{
  const map=new Map(stitches.map(s=>[s.id,s.kind]))
  return g.loopsByRound.get(row.id).filter(p=>map.has(p.stitchId)).sort((a,b)=>angleOf(a)-angleOf(b)).map(p=>map.get(p.stitchId)==='chain'?'V':'T').join('')
}

test('fragment transfer preserves 3 dc + 3 chain + 3 dc in a mixed-coordinate row',()=>{
  const {base,source,g,fragment}=fragmentFixture()
  const before=structuredClone([base,source])
  assert.equal(renderedKinds(g,source,fragment.stitches),'TTTVVVTTT')
  let id=0
  const result=planFragmentTransfer(fragment,[base,source],source.id,fragment.bases,'base-400:0',g.angleReferencesByRound.get(source.id),()=> 'copy-'+(++id))
  assert.equal(result.ok,true,result.message)
  assert.equal(result.stitches.length,9)
  assert.deepEqual([base,source],before)
  const row={...source,stitches:[...source.stitches,...result.stitches]}
  const copied=geom([base,row])
  assert.equal(renderedKinds(copied,row,result.stitches),'TTTVVVTTT')
  assert.deepEqual(result.stitches.filter(s=>s.foundationIds?.length).map(s=>s.foundationIds[0]),[400,401,402,407,408,409].map(i=>'base-'+i+':0'))
  const chains=result.stitches.filter(s=>s.kind==='chain')
  assert.equal(new Set(chains.map(s=>s.arcId)).size,1)
  assert.notEqual(chains[0].arcId,'source-arc')
  assert.equal(chains.reduce((sum,s)=>sum+(s.arcSkipped??0),0),4)
})

test('fragment transfer can paste to a differently spaced row with no existing anchors',()=>{
  const {fragment}=fragmentFixture()
  const base=denseBase(480), target=round(2,[])
  const g=geom([base,target]);let id=0
  const result=planFragmentTransfer(fragment,[base,target],target.id,g.loopsByRound.get(base.id),'base-100:0',[],()=> 'copy-'+(++id))
  assert.equal(result.ok,true,result.message)
  const row={...target,stitches:result.stitches}
  assert.equal(renderedKinds(geom([base,row]),row,result.stitches),'TTTVVVTTT')
})

test('fragment transfer with occupied foundation is atomic and rejected',()=>{
  const {base,source,g,fragment}=fragmentFixture()
  const before=structuredClone(source)
  const result=planFragmentTransfer(fragment,[base,source],source.id,fragment.bases,'base-100:0',g.angleReferencesByRound.get(source.id))
  assert.equal(result.ok,false)
  assert.match(result.message,/занята/)
  assert.deepEqual(source,before)
})

test('fragment crossing zero preserves anchored groups and complete arc',()=>{
  const {fragment}=fragmentFixture()
  const base=denseBase(480), target=round(2,[])
  const g=geom([base,target]);let id=0
  const result=planFragmentTransfer(fragment,[base,target],target.id,g.loopsByRound.get(base.id),'base-477:0',[],()=> 'copy-'+(++id))
  assert.equal(result.ok,true,result.message)
  const row={...target,stitches:result.stitches}, layout=geom([base,row])
  const byId=new Map(result.stitches.map(s=>[s.id,s]))
  const ordered=layout.loopsByRound.get(row.id).sort((a,b)=>angleOf(a)-angleOf(b))
  const first=ordered.findIndex(p=>byId.get(p.stitchId).foundationIds?.[0]==='base-477:0')
  assert.equal([...ordered.slice(first),...ordered.slice(0,first)].map(p=>byId.get(p.stitchId).kind==='chain'?'V':'T').join(''),'TTTVVVTTT')
})

function repeatFixture(){
  const n=672,base=denseBase(n),step=360/n
  const anchors=Array.from({length:55},(_,j)=>{
    const i=2*j
    return dc('anchor-'+j,i*step+(j===54?0:3),['base-'+i+':0'],j%10===0?{operation:{type:'increase',count:2}}:{})
  })
  const vps=Array.from({length:54},(_,j)=>chain('arc-'+j,(2*j+1)*step+3,{arcId:'arc-id-'+j,arcSkipped:1}))
  const stitches=[...anchors,...vps]
  const source={...round(2,stitches),repeat:{id:'repeat',stitchIds:stitches.map(s=>s.id),repeatCount:1,spacing:0}}
  return {base,source,g:geom([base,source])}
}
for(const direction of [-1,1])test(`six 112-base repeats on 672 foundations preserve 109 symbols and links (direction ${direction})`,()=>{
  const {base,source,g}=repeatFixture()
  const snapshot=structuredClone([base,source])
  let id=0
  const result=planRepeatCopies([base,source],source.id,g.loopsByRound.get(base.id),g.loopsByRound.get(source.id),g.angleReferencesByRound.get(source.id),112,6,direction,()=> 'copy-'+(++id))
  assert.equal(result.ok,true,result.message)
  assert.equal(result.stitches.length,545)
  const updated={...source,stitches:[...source.stitches,...result.stitches]}
  const layout=geom([base,updated])
  assert.deepEqual([base,source],snapshot)
  assert.equal(layout.loopsByRound.get(updated.id).length,690)
  const originals=new Map(source.stitches.map(s=>[s.id,s]))
  const copies=new Set(result.stitches.map(s=>s.id))
  assert.equal(copies.size,545)
  for(const s of updated.stitches){
    for(const branch of layout.branchesByStitch.get(s.id)??[]) assert.ok(distance(angleOf(branch.base),angleOf(branch.tip))<2,s.id)
    if(copies.has(s.id)){
      const original=originals.get(s.repeatCopyOf)
      assert.equal(s.kind,original.kind)
      assert.deepEqual(s.operation,original.operation)
      assert.equal(s.arcSkipped,original.arcSkipped)
      if(s.arcId) assert.notEqual(s.arcId,original.arcId)
      if(s.foundationIds?.length) assert.equal(s.foundationIds.length,original.foundationIds.length)
    }
  }
  assert.equal(new Set(updated.stitches.flatMap(s=>s.foundationIds??[])).size,330)
})
test('repeat rejects occupied target without changing source',()=>{
  const {base,source,g}=repeatFixture()
  const target={...source,stitches:[...source.stitches,dc('occupied',180,['base-112:0'])]}
  const before=structuredClone(target)
  const result=planRepeatCopies([base,target],target.id,g.loopsByRound.get(base.id),g.loopsByRound.get(source.id),g.angleReferencesByRound.get(source.id),112,6,1)
  assert.equal(result.ok,false)
  assert.match(result.message,/занято/)
  assert.deepEqual(target,before)
})
