import { exportSchemeImage, prepareSchemeImage } from './core/model/schemeImage'
import { normalizeAngle } from './core/geometry/angles'
import { adaptiveRounds, buildGeometry } from './core/geometry/schemeGeometry'
import type { Point, LoopPoint, Branch } from './core/geometry/schemeGeometry'
import { useLayoutEffect, useMemo, useRef, useState, useEffect } from 'react'
import './App.css'

import type {
  CrochetRound,
  Stitch,
  StitchKind,
  StitchOperation,
  SymbolOrientation,
} from './core/model/crochetTypes'

import {
  getCircularPosition,
  getPositionAngle,
  getSymbolRotation,
} from './core/geometry/circularLayout'

import { countRound, countStitch } from './core/calculations/stitchCounter'

import { loadProjects, writeProjects, makeProject, importProjectFile, exportProject } from './core/model/schemeStorage'
import type { SavedScheme, Library, Project } from './core/model/schemeStorage'

import { stitchLibrary } from './core/symbols/stitchLibrary'

const MAX_ROUNDS = 100
const initialRounds: CrochetRound[] = [
  {
    id: 'round-1',
    number: 1,
    radius: 75,
    lift: {
      enabled: true,
      chainCount: 1,
      replacesFirstStitch: true,
    },
    layout: {
      positionCount: 12,
      startAngle: -90,
    },
    stitches: [],
  },
  {
    id: 'round-2',
    number: 2,
    radius: 135,
    lift: {
      enabled: true,
      chainCount: 2,
      replacesFirstStitch: true,
    },
    layout: {
      positionCount: 0,
      startAngle: -90,
    },
    stitches: [],
  },
  {
    id: 'round-3',
    number: 3,
    radius: 195,
    lift: {
      enabled: true,
      chainCount: 3,
      replacesFirstStitch: true,
    },
    layout: {
      positionCount: 0,
      startAngle: -90,
    },
    stitches: [],
  },
]

// Преобразуем исходный SVG: нижняя и верхняя точки совпадают с концами ветви.
function branchTransform({ base, tip }: Branch) {
  const dx = tip.x - base.x
  const dy = tip.y - base.y
  const length = Math.hypot(dx, dy) || 1
  return `matrix(${-dy / length} ${dx / length} ${-dx / 40} ${-dy / 40} ${base.x} ${base.y})`
}

function FallbackSymbol({kind}: {kind: StitchKind}) {
  return <g fill="none" stroke="#245C45" strokeWidth="1.6" strokeLinecap="round">
    {kind === 'chain' ? <ellipse rx="15" ry="4"/> : kind === 'slipStich' ? <path d="M-15 2 Q0 -9 15 2"/> : <>
      <path d="M0 0 V-40"/>
      {kind === 'singleCrochet' ? <path d="M-9 -20 H9"/> : <path d="M-10 -40 H10"/>}
      {(kind === 'doubleCrochet' || kind === 'trebleCrochet') && <path d="M-7 -18 L7 -26"/>}
      {kind === 'trebleCrochet' && <path d="M-7 -26 L7 -34"/>}
    </>}
  </g>
}

const emptyScheme = (): SavedScheme => ({rounds:initialRounds,activeRoundId:'round-1',orientation:'radial',zoom:100})
function App() {
  const [home,setHome] = useState(true)
  const [library,setLibrary] = useState<Library|null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const lock=useRef(false)
  useEffect(()=>{let live=true; loadProjects(emptyScheme()).then(v=>{if(live)setLibrary(v)},e=>{if(live)setError(String(e))});return()=>{live=false}},[])
  if (!library) return <div role="status">{error ? 'Не удалось открыть схемы. Данные не изменены. '+error : 'Загрузка схем…'}</div>
  const project = library.projects.find(p=>p.id===library.activeId)!
  async function update(scheme: SavedScheme, target?: Project, name?: string) {
    if(lock.current)return false
    lock.current=true;setBusy(true)
    const updated={...project,scheme,name:name??project.name,updatedAt:Date.now()}
    const projects=library!.projects.map(p=>p.id===project.id?updated:p)
    const isNew=target&&!projects.some(p=>p.id===target.id)
    if(isNew)projects.push(target)
    const activeId=target?.id??project.id
    try {await writeProjects(isNew?[updated,target]:[updated],activeId);setLibrary({version:1,projects,activeId});return true}
    catch(e){console.error(e);return false}
    finally{lock.current=false;setBusy(false)}
  }
  async function removeProject() {
    if(lock.current)return false
    lock.current=true;setBusy(true)
    const remaining=library!.projects.filter(p=>p.id!==project.id)
    const next=remaining[0]??makeProject('Новая схема',emptyScheme())
    try {await writeProjects(remaining.length?[]:[next],next.id,project.id);setLibrary({version:1,projects:remaining.length?remaining:[next],activeId:next.id});return true}
    catch(e){console.error(e);return false}finally{lock.current=false;setBusy(false)}
  }
  async function libraryAction(target: Project, action: 'open'|'copy'|'rename'|'delete'|'create') {
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try {
      let projects=[...library!.projects], activeId=library!.activeId, writes:Project[]=[], deleted:string|undefined
      if(action==='delete') {
        if(!window.confirm(`Удалить схему «${target.name}» без возможности отмены?`))return
        projects=projects.filter(p=>p.id!==target.id);deleted=target.id
        if(!projects.length){const blank=makeProject('Новая схема',emptyScheme());projects=[blank];writes=[blank]}
        if(activeId===target.id)activeId=projects[0].id
      } else if(action==='rename') {
        const name=window.prompt('Название схемы',target.name)?.trim();if(!name)return
        const changed={...target,name:name.slice(0,512),updatedAt:Date.now()};writes=[changed];projects=projects.map(p=>p.id===target.id?changed:p)
      } else if(action==='copy'||action==='create') {
        const added=action==='copy'?makeProject((target.name+' — копия').slice(0,512),structuredClone(target.scheme)):target
        projects.push(added);writes=[added];if(action==='create')activeId=added.id
      } else activeId=target.id
      await writeProjects(writes,activeId,deleted);setLibrary({version:1,projects,activeId})
      if(action==='open'||action==='create')setHome(false)
    } catch(e){setError('Не удалось выполнить действие: '+String(e))}finally{lock.current=false;setBusy(false)}
  }
  if(home)return <SchemeLibrary projects={library.projects} busy={busy} error={error} action={libraryAction}/>
  return <Editor onHome={()=>setHome(true)} onRemove={removeProject} key={project.id} project={project} projects={library.projects} onUpdate={update} busy={busy}/>

}
function SchemeLibrary({projects,busy,error,action}:{projects:Project[];busy:boolean;error:string;action:(p:Project,a:'open'|'copy'|'rename'|'delete'|'create')=>Promise<void>}) {
  const [query,setQuery]=useState('')
  const [sort,setSort]=useState('recent')
  const [importError,setImportError]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const visible=projects.filter(p=>p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((a,b)=>sort==='name'?a.name.localeCompare(b.name,'ru'):(b.updatedAt??0)-(a.updatedAt??0))
  async function importScheme(file:File){try{setImportError('');await action(await importProjectFile(file),'create')}catch(e){setImportError('Не удалось открыть файл: '+String(e))}}
  return <main className="scheme-library">
    <header className="library-header"><div className="library-brand">✿ Crochet Studio</div><p>Пространство для создания схем вязания крючком · бета-версия</p><a className="help-link" href={import.meta.env.BASE_URL + 'guide.html'} target="_blank" rel="noopener noreferrer">Как пользоваться ↗</a></header>
    <div className="library-actions"><button disabled={busy} onClick={()=>{const name=window.prompt('Название новой схемы','Новая схема')?.trim();if(name)void action(makeProject(name.slice(0,512),emptyScheme()),'create')}}><strong>＋ Новая схема</strong><span>Создать с нуля</span></button><button disabled={busy} onClick={()=>input.current?.click()}><strong>↑ Импорт схемы</strong><span>Загрузить JSON</span></button></div>
    <input ref={input} hidden type="file" accept=".json,.txt,application/json" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void importScheme(file)}}/>
    {(error||importError)&&<p role="alert">{error||importError}</p>}
    <div className="library-toolbar"><h2>Мои схемы</h2><input aria-label="Поиск схем" placeholder="Поиск по названию" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="Сортировка" value={sort} onChange={e=>setSort(e.target.value)}><option value="recent">По изменению</option><option value="name">По названию</option></select></div>
    <div className="library-grid">{visible.map(p=><article className="library-card" key={p.id}>
      <button className="library-preview" disabled={busy} onClick={()=>void action(p,'open')} aria-label={'Открыть '+p.name}><SchemeThumbnail project={p}/></button>
      <button className="library-name" disabled={busy} onClick={()=>void action(p,'open')}>{p.name}</button>
      <small>{p.scheme.rounds.filter(r=>r.stitches.length).length} заполненных рядов · {p.scheme.rounds.length} всего</small>
      <small>{p.updatedAt?new Date(p.updatedAt).toLocaleString('ru-RU'):'Дата изменения неизвестна'}</small>
      <details><summary>Действия</summary><div className="library-card-actions"><button disabled={busy} onClick={()=>void action(p,'rename')}>Переименовать</button><button disabled={busy} onClick={()=>void action(p,'copy')}>Создать копию</button><button onClick={()=>exportProject(p)}>Скачать JSON</button><button disabled={busy} onClick={()=>void action(p,'delete')}>Удалить</button></div></details>
    </article>)}</div>{!visible.length&&<p>Схемы не найдены.</p>}
    <footer>Схемы хранятся в этом браузере. Сохраняйте резервные копии в JSON.</footer>
  </main>
}
function SchemeThumbnail({project}:{project:Project}) {
  const rows=project.scheme.rounds.filter(r=>r.stitches.length)
  return <svg viewBox="0 0 160 120" aria-hidden="true">{!rows.length?<text x="80" y="64" textAnchor="middle" fill="#78847b" fontSize="11">Пустая схема</text>:rows.map((r,i)=>{const radius=5+49*(i+1)/rows.length;const step=Math.max(1,Math.ceil(r.stitches.length/180));return <g key={r.id}><circle cx="80" cy="60" r={radius} fill="none" stroke="#b7cbb9" strokeWidth=".4"/>{r.stitches.filter((_,j)=>j%step===0).map(st=>{const a=st.angle*Math.PI/180;return <circle key={st.id} cx={80+radius*Math.cos(a)} cy={60+radius*Math.sin(a)} r={Math.max(.45,Math.min(1.6,16/rows.length))} fill="#39785b"/>})}</g>})}</svg>
}
function readPanelPreference<T extends boolean | number>(key: string, fallback: T): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`crochet-ui-${key}`) ?? 'null')
    if (typeof fallback === 'boolean' && typeof value === 'boolean') return value as T
    if (typeof fallback === 'number' && typeof value === 'number' && Number.isFinite(value)) return Math.max(180, Math.min(420, value)) as T
  } catch { /* Storage may be unavailable. */ }
  return fallback
}
function Editor({project,projects,onUpdate,busy,onRemove,onHome}: {onHome:()=>void;onRemove:()=>Promise<boolean>;project:Project;projects:Project[];onUpdate:(scheme:SavedScheme,target?:Project,name?:string)=>Promise<boolean>;busy:boolean}) {
  const [leftOpen, setLeftOpen] = useState<boolean>(() => readPanelPreference("leftOpen", true))
  const [rightOpen, setRightOpen] = useState<boolean>(() => readPanelPreference("rightOpen", true))
  const [leftWidth, setLeftWidth] = useState<number>(() => readPanelPreference("leftWidth", 250))
  const [rightWidth, setRightWidth] = useState<number>(() => readPanelPreference("rightWidth", 265))
  useEffect(() => {
    try { Object.entries({leftOpen,rightOpen,leftWidth,rightWidth}).forEach(([key,value]) => localStorage.setItem(`crochet-ui-${key}`, JSON.stringify(value))) } catch { /* Keep editing if storage is unavailable. */ }
  }, [leftOpen,rightOpen,leftWidth,rightWidth])
  function resizePanel(e: React.PointerEvent<HTMLDivElement>, side: 'left' | 'right') {
    if (e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    const start = e.clientX
    const width = side === 'left' ? leftWidth : rightWidth
    const setWidth = side === 'left' ? setLeftWidth : setRightWidth
    handle.setPointerCapture(e.pointerId)
    const move = (event: PointerEvent) => setWidth(Math.max(180, Math.min(420, width + (event.clientX-start)*(side==='left'?1:-1))))
    const stop = () => { handle.removeEventListener('pointermove',move); handle.removeEventListener('lostpointercapture',stop) }
    handle.addEventListener('pointermove',move)
    handle.addEventListener('lostpointercapture',stop)
  }

  const savedScheme = project.scheme
  const [rawRounds, setRawRounds] = useState<CrochetRound[]>(
    savedScheme?.rounds.map((round, index) => index === 0 ? round : { ...round, layout: { ...round.layout, positionCount: 0 } }) ?? initialRounds
  )

  const [activeRoundId, setActiveRoundId] = useState(savedScheme?.activeRoundId ?? 'round-1')
  const rounds = useMemo(() => adaptiveRounds(rawRounds), [rawRounds])
  const [history, setHistory] = useState<{rounds: CrochetRound[]; activeRoundId: string}[]>([])
  function setRounds(update: (current: CrochetRound[]) => CrochetRound[]) {
    const next = update(rawRounds)
    if (next === rawRounds) return
    setHistory(old => [...old.slice(-49), {rounds: rawRounds, activeRoundId}])
    setRawRounds(next)
  }
  function undoLastAction() {
    const last = history.at(-1)
    if (!last) return
    setRawRounds(last.rounds)
    setActiveRoundId(last.activeRoundId)
    setHistory(old => old.slice(0,-1))
    clearSelection()
    const restored = last.rounds.find(r => r.id === last.activeRoundId)
    setRepeatWidth(restored?.repeat?.foundationWidth ?? 3)
    setRepeatTotal(Math.max(2, restored?.repeat?.repeatCount ?? 6))
    setArcDirection(restored?.repeat?.direction ?? -1)
  }


  const [selectedStitch, setSelectedStitch] = useState(
    () => stitchLibrary.find(
      stitch => stitch.kind === 'doubleCrochet'
    ) ?? stitchLibrary[0]
  )

  const [attachment, setAttachment] = useState<'loop' | 'arc'>('loop')
  const [slipTransition, setSlipTransition] = useState(true)
  const transitionMode = selectedStitch.kind === 'slipStich' && slipTransition
  const [operationType, setOperationType] = useState<StitchOperation['type']>('single')
  const [operationCount, setOperationCount] = useState<2 | 3 | 4 | 5>(2)

  const supportsGroupedOperation =
    selectedStitch.stitchCount === 1 && selectedStitch.foundationCount === 1 &&
    selectedStitch.kind !== 'slipStich'

  const effectiveOperationType = supportsGroupedOperation ? operationType : 'single'

  const selectedOperation: StitchOperation = effectiveOperationType === 'single'
    ? { type: 'single', count: 1 }
    : { type: effectiveOperationType, count: operationCount }

  const [zoom, setZoom] = useState(savedScheme?.zoom ?? 100)
  const canvasRef = useRef<HTMLDivElement>(null)
  const previousCanvasSize = useRef<number | null>(null)

  // Радиальная ориентация используется по умолчанию
  const [orientation, setOrientation] =
    useState<SymbolOrientation>(savedScheme?.orientation ?? 'radial')

  const activeRound = rounds.find(
    round => round.id === activeRoundId
  ) ?? rounds[0]

  const [repeatEditing, setRepeatEditing] = useState(false)
  const [repeatTotal, setRepeatTotal] = useState(6)
  const [repeatWidth, setRepeatWidth] = useState(3)
  const [arcCount, setArcCount] = useState(3)
  const [arcDirection, setArcDirection] = useState(-1)
  const [arcSkip, setArcSkip] = useState(2)
  const [moving, setMoving] = useState(false)
  const [draftIds, setDraftIds] = useState<string[]>([])
  const [areaMode, setAreaMode] = useState(false)
  const [selectionBox, setSelectionBox] = useState<{start: Point; end: Point} | null>(null)
  const dragStart = useRef<Point | null>(null)
  function localPoint(svg: SVGSVGElement, x: number, y: number): Point | null {
    const matrix = svg.getScreenCTM()
    if (!matrix) return null
    const p = svg.createSVGPoint(); p.x = x; p.y = y
    return p.matrixTransform(matrix.inverse())
  }
  const [liftCount, setLiftCount] = useState(3)
  const [liftBranch, setLiftBranch] = useState(0)
  const [failedSymbols, setFailedSymbols] = useState<string[]>([])
  const markFailed = (path: string) => setFailedSymbols(old => old.includes(path) ? old : [...old, path])
  function clearSelection() {
    setRepeatEditing(false); setDraftIds([]); setMoving(false); setPendingIds([]); setAreaMode(false); setSelectionBox(null); dragStart.current = null
  }
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const [selectionRound,setSelectionRound]=useState<string|null>(null)
  if(selectionRound!==activeRoundId){
    setSelectionRound(activeRoundId)
    setRepeatEditing(false); setDraftIds([]); setMoving(false); setPendingIds([]); setAreaMode(false); setSelectionBox(null)
    setRepeatWidth(activeRound.repeat?.foundationWidth ?? 3)
    setRepeatTotal(Math.max(2, activeRound.repeat?.repeatCount ?? 6))
    setArcDirection(activeRound.repeat?.direction ?? -1)
  }
  useEffect(()=>{dragStart.current=null},[activeRoundId])
  function resetRoundRepeat() {
    if (!window.confirm(`Сбросить раппорт ряда ${activeRound.number}? Все нарисованные элементы и связи сохранятся.`)) return
    setRounds(rs => rs.map(r => r.id === activeRound.id ? {
      ...r, repeat: undefined, stitches: r.stitches.map(st => ({...st, repeatCopyOf: undefined}))
    } : r))
    clearSelection()
  }
  const markedIds = new Set(repeatEditing ? draftIds : activeRound.repeat?.stitchIds ?? [])
  const selectedForLift = activeRound.stitches.find(s => draftIds.length === 1 && s.id === draftIds[0])
  const canLift = !!selectedForLift && ['singleCrochet','halfDoubleCrochet','doubleCrochet','trebleCrochet'].includes(selectedForLift.kind)
  const liftBranchCount = selectedForLift?.operation?.count ?? 1
  const liftKey=JSON.stringify([selectedForLift?.id,selectedForLift?.liftBranchIndex,selectedForLift?.liftChainCount,selectedForLift?.kind])
  const [previousLiftKey,setPreviousLiftKey]=useState(liftKey)
  if(previousLiftKey!==liftKey){
    setPreviousLiftKey(liftKey)
    setLiftBranch(selectedForLift?.liftBranchIndex ?? 0)
    if (selectedForLift) setLiftCount(selectedForLift.liftChainCount ?? ({singleCrochet:1,halfDoubleCrochet:2,doubleCrochet:3,trebleCrochet:4}[selectedForLift.kind as string] ?? 3))
  }
  function toggleRepeatStitch(id: string) {
    setDraftIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  }
  function commitRepeat() {
    const ids = activeRound.stitches.filter(s => draftIds.includes(s.id) && !s.slipTransition).map(s => s.id)
    if (!ids.length) return
    if (activeRound.stitches.some(s => s.repeatCopyOf)) { window.alert('Сначала удали созданные копии раппорта или оставь существующий раппорт.'); return }
    setRounds(rs => rs.map(r => r.id === activeRound.id ? { ...r, repeat: { id: r.repeat?.id ?? crypto.randomUUID(), stitchIds: ids, repeatCount: 1, spacing: 0 } } : r))
    clearSelection()
  }
  function convertLift(remove = false) {
    if (!canLift || !selectedForLift) return
    if (!remove && activeRound.stitches.some(s => s.id !== selectedForLift.id && s.liftChainCount)) { window.alert('В ряду уже есть подъём. Выдели его и нажми «Вернуть обычный столбик», затем назначь новый подъём.'); return }
    setRounds(rs => rs.map(r => r.id === activeRound.id ? { ...r, stitches: r.stitches.map(s => s.id === selectedForLift.id ? { ...s, liftChainCount: remove ? undefined : liftCount, liftBranchIndex: remove ? undefined : Math.min(liftBranch, liftBranchCount - 1) } : s) } : r))
  }
  const statistics = countRound(activeRound)
  const previousRound = rounds[rounds.findIndex(r => r.id === activeRound.id) - 1]
  const geometry = useMemo(() => buildGeometry(rounds), [rounds])
  const [branchView, setBranchView] = useState(false)
  const [branchFullRows, setBranchFullRows] = useState(3)
  const [showAllBases, setShowAllBases] = useState(false)
  // Hide only generated copies; keep unassigned stitches and transitions editable.
  const isVisibleStitch = (round: CrochetRound, stitch: Stitch) =>
    !branchView || round.number <= branchFullRows || !stitch.repeatCopyOf || !!round.repeat?.stitchIds.includes(stitch.id)
  const selectionTargets = activeRound.stitches.filter(stitch => isVisibleStitch(activeRound, stitch)).map(stitch => {
    const branches = geometry.branchesByStitch.get(stitch.id) ?? []
    const point = (stitch.slipTransition ? geometry.allLoops.get(stitch.foundationIds?.[0] ?? '') : undefined) ?? geometry.loopsByRound.get(activeRound.id)?.find(p => p.stitchId === stitch.id) ?? getCircularPosition(300, 300, activeRound.radius, stitch.angle)
    return { id: stitch.id, branches, point }
  })
  function pickNearest(p: Point) {
    let best: string | undefined
    let distance = 12
    for (const target of selectionTargets) {
      const d = target.branches.length ? Math.min(...target.branches.map(({base,tip}) => {
        const dx = tip.x-base.x, dy = tip.y-base.y
        const t = Math.max(0, Math.min(1, ((p.x-base.x)*dx+(p.y-base.y)*dy)/(dx*dx+dy*dy || 1)))
        return Math.hypot(p.x-base.x-t*dx,p.y-base.y-t*dy)
      })) : Math.hypot(p.x-target.point.x,p.y-target.point.y)
      if (d < distance) { distance = d; best = target.id }
    }
    if (best) toggleRepeatStitch(best)
  }
  function selectArea(a: Point, b: Point) {
    const inside = (p: Point) => p.x >= Math.min(a.x,b.x) && p.x <= Math.max(a.x,b.x) && p.y >= Math.min(a.y,b.y) && p.y <= Math.max(a.y,b.y)
    const ids = selectionTargets.filter(t => t.branches.length ? t.branches.some(branch => inside(branch.tip) || inside({x:(branch.tip.x+branch.base.x)/2,y:(branch.tip.y+branch.base.y)/2})) : inside(t.point)).map(t => t.id)
    setDraftIds(old => [...new Set([...old,...ids])])
  }
  const requiresFoundation = !!previousRound && (transitionMode || selectedStitch.foundationCount > 0)
  const requiredCount = effectiveOperationType === 'decrease' ? operationCount : selectedStitch.foundationCount
  const availableLoops = useMemo(()=>previousRound ? geometry.loopsByRound.get(previousRound.id) ?? [] : [],[previousRound,geometry])
  // Minimal circular interval containing all linked foundations of the source repeat.
  const repeatEstimate = useMemo(() => {
    const n = availableLoops.length
    const ids = new Set(repeatEditing ? draftIds : activeRound.repeat?.stitchIds ?? [])
    const source = activeRound.stitches.filter(st => ids.has(st.id) && !st.slipTransition)
    const foundations = [...new Set(source.flatMap(st => st.foundationIds ?? []))]
    if (!n || !foundations.length) return null
    const ordered = [...availableLoops].sort((a,b) => normalizeAngle(Math.atan2(a.y-300,a.x-300)*180/Math.PI+90)-normalizeAngle(Math.atan2(b.y-300,b.x-300)*180/Math.PI+90))
    const index = new Map(ordered.map((p,i) => [p.id,i]))
    const indices = foundations.map(id => index.get(id))
    if (indices.some(i => i === undefined)) return null
    const sorted = (indices as number[]).sort((a,b)=>a-b)
    let largestGap = 0
    for (let i=0;i<sorted.length;i++) {
      const next = i+1 < sorted.length ? sorted[i+1] : sorted[0]+n
      largestGap = Math.max(largestGap,next-sorted[i])
    }
    return { width: n-largestGap+1, linked: sorted.length }
  }, [availableLoops, repeatEditing, draftIds, activeRound])
  const visibleFoundationIds = new Set(previousRound?.stitches.filter(st => isVisibleStitch(previousRound, st)).map(st => st.id) ?? [])
  const suggestedWidth = Number.isInteger(repeatTotal) && repeatTotal >= 2 && repeatTotal <= 100 && availableLoops.length >= repeatTotal ? Math.floor(availableLoops.length/repeatTotal) : 0
  const underArc = requiresFoundation && !transitionMode && attachment === 'arc' && effectiveOperationType !== 'decrease'
  const arcOf = (loop: LoopPoint) => previousRound?.stitches.find(s => s.id === loop.stitchId)?.arcId
  const usedFoundationIds = new Set(activeRound.stitches.filter(s => !s.slipTransition).flatMap(stitch => stitch.foundationIds ?? []))
  useEffect(() => { setPendingIds([]) }, [activeRoundId, selectedStitch.kind, effectiveOperationType, operationCount, attachment, transitionMode])

  const [fragment, setFragment] = useState<{sourceNumber:number; stitches:Stitch[]; bases:LoopPoint[]} | null>(null)
  const [pasteMode, setPasteMode] = useState(false)
  const pasteKey=JSON.stringify([activeRoundId,repeatEditing])
  const [previousPasteKey,setPreviousPasteKey]=useState(pasteKey)
  if(previousPasteKey!==pasteKey){setPreviousPasteKey(pasteKey);setPasteMode(false)}
  function copyFragment() {
    const chosen = activeRound.stitches.filter(st => draftIds.includes(st.id))
    if (!chosen.length || !previousRound) return
    if (chosen.some(st => st.arcId && activeRound.stitches.some(other => other.arcId === st.arcId && !draftIds.includes(other.id)))) {
      window.alert('Выдели арку целиком.'); return
    }
    if (!chosen.some(st => st.foundationIds?.length)) { window.alert('Выдели хотя бы один элемент с основанием.'); return }
    setFragment({sourceNumber:activeRound.number, stitches:structuredClone(chosen), bases:structuredClone(availableLoops)})
    clearSelection()
  }
  function pasteFragment(target:LoopPoint) {
    if (!fragment || !previousRound) return
    const fail = (message:string) => window.alert(message)
    const angleOf = (p:Point) => Math.atan2(p.y-300,p.x-300)*180/Math.PI
    const order = (points:LoopPoint[]) => [...points].sort((a,b)=>normalizeAngle(angleOf(a)+90)-normalizeAngle(angleOf(b)+90))
    const old = order(fragment.bases), next = order(availableLoops)
    const mod = (i:number,n:number) => ((i%n)+n)%n
    const ids = [...new Set(fragment.stitches.flatMap(st=>st.foundationIds ?? []))]
    const indices = ids.map(id=>old.findIndex(p=>p.id===id)).sort((a,b)=>a-b)
    if (!indices.length || indices.some(i=>i<0) || !next.length) return fail('Не найдены основания фрагмента.')
    let anchor=indices[0], gap=-1
    for(let i=0;i<indices.length;i++) { const j=(i+1)%indices.length; const d=indices[j]+(j===0?old.length:0)-indices[i]; if(d>gap){gap=d;anchor=indices[j]} }
    const width=old.length-gap+1
    if(width>next.length) return fail('Недостаточно петель основания.')
    const start=next.findIndex(p=>p.id===target.id); if(start<0)return
    const map=new Map(ids.map(id=>[id,next[mod(start+mod(old.findIndex(p=>p.id===id)-anchor,old.length),next.length)]]))
    if([...map.values()].some(p=>usedFoundationIds.has(p.id))) return fail('Часть основания уже занята. Выбери другое начало.')
    const arcMap=new Map<string,string>()
    const copies:Stitch[]=[]
    const anchors=fragment.stitches.filter(st=>st.foundationIds?.length).map(st=>{
      const pts=st.foundationIds!.map(id=>map.get(id)!)
      return {old:normalizeAngle(st.angle), next:normalizeAngle(Math.atan2(pts.reduce((a,p)=>a+p.y-300,0),pts.reduce((a,p)=>a+p.x-300,0))*180/Math.PI)}
    }).sort((a,b)=>a.old-b.old)
    function mappedAngle(angle:number) {
      const a=normalizeAngle(angle)
      if(anchors.length===1) return normalizeAngle(anchors[0].next + (a-anchors[0].old)*old.length/next.length)
      let i=anchors.length-1; while(i>=0 && anchors[i].old>a)i--; if(i<0)i=anchors.length-1
      const left=anchors[i],right=anchors[(i+1)%anchors.length]
      const span=normalizeAngle(right.old-left.old)
      return normalizeAngle(left.next+(span?normalizeAngle(a-left.old)/span:0)*normalizeAngle(right.next-left.next))
    }
    for(const st of fragment.stitches){
      const mapped=(st.foundationIds??[]).map(id=>map.get(id)!)
      if(countStitch(st).foundationCount>0 && !mapped.length)return fail('У элемента отсутствует основание.')
      let foundationArcId:string|undefined
      if(st.foundationArcId){foundationArcId=mapped[0]?arcOf(mapped[0]):undefined;if(!foundationArcId || mapped.some(p=>arcOf(p)!==foundationArcId) || next.filter(p=>arcOf(p)===foundationArcId).length!==mapped.length)return fail('На новом основании нет подходящей целой арки.')}
      if(st.slipTransition && activeRound.stitches.some(x=>x.slipTransition && x.foundationIds?.some(id=>mapped.some(p=>p.id===id))))return fail('Переход уже существует.')
      if(st.arcId && !arcMap.has(st.arcId))arcMap.set(st.arcId,crypto.randomUUID())
      const angle=mapped.length?Math.atan2(mapped.reduce((a,p)=>a+p.y-300,0),mapped.reduce((a,p)=>a+p.x-300,0))*180/Math.PI:mappedAngle(st.angle)
      copies.push({...st,id:crypto.randomUUID(),angle:normalizeAngle(angle),foundationIds:st.foundationIds?mapped.map(p=>p.id):undefined,foundationArcId,arcId:st.arcId?arcMap.get(st.arcId):undefined,repeatCopyOf:undefined,liftChainCount:undefined,liftBranchIndex:undefined})
    }
    if(!window.confirm(`Вставить ${copies.length} элементов в ряд ${activeRound.number}?`))return
    setRounds(rs=>rs.map(r=>r.id===activeRound.id?{...r,stitches:[...r.stitches,...copies]}:r))
    setPasteMode(false);setPendingIds([])
  }
  function selectFoundation(loop: LoopPoint) {
    if(pasteMode){pasteFragment(loop);return}
    if (repeatEditing || !requiresFoundation) return
    if (transitionMode) {
      if (activeRound.stitches.some(s => s.slipTransition && s.foundationIds?.includes(loop.id))) return
      const stitch: Stitch = { id: crypto.randomUUID(), kind: selectedStitch.kind, symbol: selectedStitch.symbol, angle: Math.atan2(loop.y-300,loop.x-300)*180/Math.PI, foundationIds: [loop.id], stitchCount: 0, foundationCount: 0, slipTransition: true }
      setRounds(rs => rs.map(r => r.id === activeRound.id ? {...r, stitches: [...r.stitches, stitch]} : r))
      return
    }
    if (pendingIds.includes(loop.id)) {
      setPendingIds(ids => ids.filter(id => id !== loop.id))
      return
    }
    const foundationArcId = underArc ? arcOf(loop) : undefined
    if (underArc && !foundationArcId) return
    const ids = foundationArcId ? availableLoops.filter(p => arcOf(p) === foundationArcId).map(p => p.id) : [...pendingIds, loop.id]
    if (!underArc && ids.length < requiredCount) { setPendingIds(ids); return }
    const points = ids.map(id => availableLoops.find(p => p.id === id))
    if (points.some(p => !p)) { setPendingIds([]); return }
    const x = points.reduce((sum, p) => sum + p!.x - 300, 0)
    const y = points.reduce((sum, p) => sum + p!.y - 300, 0)
    const angle = Math.atan2(y, x) * 180 / Math.PI
    const stitch: Stitch = {
      id: crypto.randomUUID(), kind: selectedStitch.kind, symbol: selectedStitch.symbol,
      operation: selectedOperation, angle, foundationIds: ids, foundationArcId,
      stitchCount: selectedStitch.stitchCount, foundationCount: selectedStitch.foundationCount,
    }
    setRounds(current => current.map(r => r.id === activeRound.id
      ? { ...r, stitches: [...r.stitches, stitch] } : r))
    setPendingIds([])
  }

  const outerRadius = Math.max(rounds[rounds.length - 1].radius, ...Array.from(geometry.loopsByRound.values(), points => points.reduce((max,p) => Math.max(max,Math.hypot(p.x-300,p.y-300)),0)))

  const canvasSize = Math.max(
    600,
    (outerRadius + 60) * 2
  )

  const canvasOrigin = 300 - canvasSize / 2
  const renderedSize = canvasSize * zoom / 100

  useLayoutEffect(() => {
    const viewport = canvasRef.current
    if (!viewport) return

    const previousSize = previousCanvasSize.current
    if (previousSize === null) {
      viewport.scrollLeft = Math.max(0, (renderedSize - viewport.clientWidth) / 2)
      viewport.scrollTop = Math.max(0, (renderedSize - viewport.clientHeight) / 2)
    } else if (previousSize !== renderedSize) {
      const centerX = viewport.scrollLeft + viewport.clientWidth / 2
      const centerY = viewport.scrollTop + viewport.clientHeight / 2
      const ratio = renderedSize / previousSize
      viewport.scrollLeft = centerX * ratio - viewport.clientWidth / 2
      viewport.scrollTop = centerY * ratio - viewport.clientHeight / 2
    }
    previousCanvasSize.current = renderedSize
  }, [renderedSize])

  const snapshot = useMemo<SavedScheme>(()=>({rounds,activeRoundId,orientation,zoom}),[rounds,activeRoundId,orientation,zoom])
  const currentScheme = () => snapshot
  const [status,setStatus]=useState('Сохранено')
  const saved=useRef(snapshot)
  const [savedSnapshot,setSavedSnapshot]=useState(snapshot)
  const latest=useRef(snapshot)
  const updateRef=useRef(onUpdate)
  const saving=useRef(false)
  useLayoutEffect(()=>{latest.current=snapshot;updateRef.current=onUpdate},[snapshot,onUpdate])
  useEffect(()=>{
    const timer=window.setInterval(async()=>{
      if(saving.current||latest.current===saved.current)return
      const value=latest.current
      saving.current=true
      try{
        const ok=await updateRef.current(value)
        if(ok){saved.current=value;setSavedSnapshot(value)}
        setStatus(ok?'Сохранено':'Ошибка сохранения — выгрузи JSON')
      }finally{saving.current=false}
    },30000)
    return()=>window.clearInterval(timer)
  },[])
  const dirty=snapshot!==savedSnapshot
  useEffect(()=>{
    if(!dirty)return
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''}
    window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)
  },[dirty])
  async function saveOrSwitch(target?:Project,name?:string) {
    if(saving.current)return false
    saving.current=true
    try{
      const ok=await onUpdate(snapshot,target,name)
      if(ok){saved.current=snapshot;setSavedSnapshot(snapshot)}
      setStatus(ok?'Сохранено':'Ошибка сохранения — выгрузи JSON')
      if(!ok)window.alert('Не удалось сохранить. Схема не переключена. Попробуй ещё раз или выгрузи JSON.')
      return ok
    }finally{saving.current=false}
  }
  function saveScheme(){void saveOrSwitch()}
  const [imageOptions,setImageOptions]=useState(false)
  const [prefs] = useState(()=>{try{return JSON.parse(localStorage.getItem('crochet-export-v1')||'{}') ?? {}}catch{return {}}})
  const [imageFormat,setImageFormat]=useState<'svg'|'png'>(prefs.imageFormat==='png'?'png':'svg')
  const [branchOnly,setBranchOnly]=useState(prefs.branchOnly===true)
  const [fullRows,setFullRows]=useState<number>(Number.isFinite(prefs.fullRows)?Math.max(0,prefs.fullRows):3)
  const [imageNumbers,setImageNumbers]=useState(prefs.imageNumbers!==false)
  const [imageHighlight,setImageHighlight]=useState(prefs.imageHighlight!==false)
  const [monochrome,setMonochrome]=useState(prefs.monochrome===true)
  const [thickness,setThickness]=useState<number>(Number.isFinite(prefs.thickness)?Math.max(.5,Math.min(2.5,prefs.thickness)):1)
  const [scale,setScale]=useState<number>([1,2,4].includes(prefs.scale)?prefs.scale:2)
  const [customRange,setCustomRange]=useState(false)
  const [first,setFirst]=useState(1)
  const [last,setLast]=useState(rounds.length)
  const [preview,setPreview]=useState('')
  const [previewError,setPreviewError]=useState('')
  const [exporting,setExporting]=useState(false)
  const options=useMemo(()=>({fullRows,branch:branchOnly,numbers:imageNumbers,highlight:imageHighlight&&!monochrome,first:customRange?first:1,last:customRange?last:rounds.length,monochrome,thickness,scale}),[fullRows,branchOnly,imageNumbers,imageHighlight,customRange,first,last,rounds.length,monochrome,thickness,scale])
  const rangeError=options.first>options.last||options.first<1||options.last>rounds.length?'Проверь диапазон рядов':branchOnly&&rounds.some(r=>r.number>=options.first&&r.number<=options.last&&r.number>fullRows&&r.stitches.length&&!r.repeat?.stitchIds.length)?'Задай раппорт в каждом экспортируемом непустом ряду после начальных.':''
  useEffect(()=>{try{localStorage.setItem('crochet-export-v1',JSON.stringify({imageFormat,branchOnly,fullRows,imageNumbers,imageHighlight,monochrome,thickness,scale}))}catch{/* storage unavailable */}},[imageFormat,branchOnly,fullRows,imageNumbers,imageHighlight,monochrome,thickness,scale])
  const previewKey=useMemo(()=>({imageOptions,options,rangeError,rounds}),[imageOptions,options,rangeError,rounds])
  const [previousPreviewKey,setPreviousPreviewKey]=useState(previewKey)
  if(previousPreviewKey!==previewKey){setPreviousPreviewKey(previewKey);setPreview('');setPreviewError('')}
  useEffect(()=>{
    if(!imageOptions||rangeError)return
    let live=true;let url='';const timer=window.setTimeout(()=>{const svg=canvasRef.current?.querySelector('svg');if(!svg)return;void prepareSchemeImage(svg,options).then(({blob})=>{if(live){url=URL.createObjectURL(blob);setPreview(url)}},e=>{if(live)setPreviewError(String(e))})},180)
    return()=>{live=false;clearTimeout(timer);if(url)URL.revokeObjectURL(url)}
  },[imageOptions,options,rangeError,rounds])
  async function saveImage(){
    const svg=canvasRef.current?.querySelector('svg');if(!svg||exporting||rangeError)return
    setExporting(true)
    try{await exportSchemeImage(svg,project.name,imageFormat,options)}catch(e){window.alert('Ошибка экспорта: '+String(e))}finally{setExporting(false)}
  }
  const fileInput = useRef<HTMLInputElement>(null)
  async function importFile(file: File) {
    try {
      const imported = await importProjectFile(file)
      await saveOrSwitch(imported)
    } catch(e) { window.alert('Не удалось открыть файл: '+String(e)) }
  }

  function addStitch(positionIndex: number) {
    if (repeatEditing || previousRound) return
    if (activeRound.stitches.some(
      stitch => Math.abs(
        normalizeAngle(stitch.angle -
          getPositionAngle(
            positionIndex,
            activeRound.layout.positionCount,
            activeRound.layout.startAngle
          ))
      ) < 0.01
    )) {
      return
    }

    const angle = getPositionAngle(
      positionIndex,
      activeRound.layout.positionCount,
      activeRound.layout.startAngle
    )

    const newStitch: Stitch = {
      id: crypto.randomUUID(),
      kind: selectedStitch.kind,
      symbol: selectedStitch.symbol,
      operation: selectedOperation,
      angle,
      stitchCount: selectedStitch.stitchCount,
      foundationCount: selectedStitch.foundationCount,
    }

    setRounds(current =>
      current.map(round =>
        round.id === activeRoundId
          ? {
              ...round,
              stitches: [...round.stitches, newStitch],
            }
          : round
      )
    )
  }

  function addChainAtPoint(x: number, y: number) {
    if (pasteMode || repeatEditing || !previousRound || selectedStitch.kind !== 'chain') return
    const angle = Math.atan2(y - 300, x - 300) * 180 / Math.PI
    const stitch: Stitch = {
      id: crypto.randomUUID(), kind: selectedStitch.kind,
      symbol: selectedStitch.symbol, operation: { type: 'single', count: 1 },
      angle, stitchCount: selectedStitch.stitchCount,
      foundationCount: 0,
    }
    setRounds(current => current.map(round => round.id === activeRound.id
      ? { ...round, stitches: [...round.stitches, stitch] } : round))
  }

  function deleteStitches(ids: string[]) {
    const chosen = new Set(ids)
    if (!chosen.size) return
    if (rounds.some(r => r.stitches.some(st => !chosen.has(st.id) && st.foundationIds?.some(id => chosen.has(id.split(':')[0]))))) {
      window.alert('Сначала удали связанные элементы следующих рядов.')
      return
    }
    setPendingIds([])
    setDraftIds(old => old.filter(id => !chosen.has(id)))
    setRounds(rs => rs.map(r => {
      if (r.id !== activeRound.id) return r
      const stitches = r.stitches.filter(st => !chosen.has(st.id))
      const sourceIds = r.repeat?.stitchIds.filter(id => !chosen.has(id)) ?? []
      return {...r, stitches, repeat: r.repeat && sourceIds.length ? {...r.repeat, stitchIds: sourceIds} : undefined}
    }))
  }
  function duplicateRepeat() {
    const repeat = activeRound.repeat
    if (!repeat || repeatEditing) return
    if (!Number.isInteger(repeatTotal) || repeatTotal < 2 || repeatTotal > 100 || (previousRound && (!Number.isInteger(repeatWidth) || repeatWidth < 1 || repeatWidth > availableLoops.length))) { window.alert('Укажи целое число повторений от 2 до 100 и ширину от 1 до числа петель основания.'); return }
    if (activeRound.stitches.some(s => s.repeatCopyOf)) { window.alert('Копии уже существуют. Для повторного дублирования сначала удали их.'); return }
    const source = activeRound.stitches.filter(s => repeat.stitchIds.includes(s.id) && !s.slipTransition)
    if (!source.length || source.some(s => s.repeatCopyOf)) return
    const angleOf = (p: Point) => Math.atan2(p.y-300,p.x-300)*180/Math.PI
    const ordered = [...availableLoops].sort((a,b)=>normalizeAngle(angleOf(a)+90)-normalizeAngle(angleOf(b)+90))
    const direction = arcDirection
    const step = previousRound ? direction * 360 * repeatWidth / ordered.length : direction * 360 / repeatTotal
    if (previousRound && (!ordered.length || repeatWidth * repeatTotal > ordered.length)) { window.alert('Недостаточно петель основания для указанной ширины и числа повторений.'); return }
    const copies: Stitch[] = []
    const allocated = new Set(activeRound.stitches.filter(s => !s.slipTransition).flatMap(s => s.foundationIds ?? []))
    const originalFoundations = [...new Set(source.flatMap(s => s.foundationIds ?? []))]
    const indexAt = (i:number) => ((i%ordered.length)+ordered.length)%ordered.length
    const foundationIndices = originalFoundations.map(id => ordered.findIndex(p => p.id === id))
    let anchorIndex = -1
    if (previousRound) {
      if (!foundationIndices.length || foundationIndices.some(i => i < 0)) {
        window.alert('Выбери раппорт с корректно привязанным основанием.'); return
      }
      anchorIndex = foundationIndices.find(start =>
        foundationIndices.every(i => indexAt(direction * (i - start)) < repeatWidth)
      ) ?? -1
      if (anchorIndex < 0) {
        window.alert('Основания исходного раппорта не помещаются в указанную ширину. Проверь выделение и ширину раппорта.'); return
      }
    }
    for (let k=1;k<repeatTotal;k++) {
      const map = new Map<string,string>()
      for (const id of originalFoundations) {
        const i = ordered.findIndex(p=>p.id===id)
        const target = ordered[indexAt(i+direction*k*repeatWidth)]
        if (!target || allocated.has(target.id)) { window.alert(`Повтор ${k+1}: основание уже занято.`); return }
        map.set(id,target.id); allocated.add(target.id)
      }
      const rotation = previousRound ? angleOf(ordered[indexAt(anchorIndex+direction*k*repeatWidth)])-angleOf(ordered[anchorIndex]) : k*step
      const arcMap = new Map<string,string>()
      for (const st of source) {
        if (previousRound && countStitch(st).foundationCount > 0 && !st.foundationIds?.length) { window.alert('У исходного элемента нет связи с основанием.'); return }
        const mappedIds = st.foundationIds?.map(id=>map.get(id)!)
        let foundationArcId: string | undefined
        if (st.foundationArcId) {
          const targets = mappedIds?.map(id => availableLoops.find(p => p.id === id)) ?? []
          foundationArcId = targets[0] ? arcOf(targets[0]) : undefined
          if (!foundationArcId || targets.some(p => !p || arcOf(p) !== foundationArcId) || availableLoops.filter(p => arcOf(p) === foundationArcId).length !== targets.length) { window.alert('Соответствующая арка основания не найдена.'); return }
        }
        const angle = normalizeAngle(st.angle+rotation)
        if (!previousRound && [...activeRound.stitches,...copies].some(x=>Math.abs(((x.angle-angle+540)%360)-180)<.01)) {window.alert('Копия пересекается с существующим элементом.');return}
        if(st.arcId && !arcMap.has(st.arcId)) arcMap.set(st.arcId,crypto.randomUUID())
        copies.push({...st,id:crypto.randomUUID(),angle,foundationIds:mappedIds,foundationArcId,liftChainCount:undefined,liftBranchIndex:undefined,repeatCopyOf:st.id,arcId:st.arcId?arcMap.get(st.arcId):undefined})
      }
    }
    setRounds(rs => rs.map(r => r.id===activeRound.id ? {...r,stitches:[...r.stitches,...copies],repeat:{...repeat,repeatCount:repeatTotal,spacing:step,foundationWidth:repeatWidth,direction}} : r))
  }
  function createArc() {
    if(!previousRound || !selectedForLift?.foundationIds?.length) return
    const ordered=[...availableLoops].sort((a,b)=>normalizeAngle(Math.atan2(a.y-300,a.x-300)*180/Math.PI+90)-normalizeAngle(Math.atan2(b.y-300,b.x-300)*180/Math.PI+90))
    const ids = selectedForLift.foundationIds!
    // Use the last occupied foundation in the requested direction.
    const startId = ids.find(id => { const index = ordered.findIndex(p=>p.id===id); return index>=0 && !ids.includes(ordered[(index+arcDirection+ordered.length)%ordered.length]?.id) })
    const i=ordered.findIndex(p=>p.id===startId); if(i<0 || arcSkip+1>=ordered.length)return
    const angleAt=(j:number)=>Math.atan2(ordered[(j+ordered.length)%ordered.length].y-300,ordered[(j+ordered.length)%ordered.length].x-300)*180/Math.PI
    // Geometry uses saved angles for block order. Convert the new arc into
    // that same coordinate system, rather than mixing saved and live angles.
    const start=selectedForLift.angle
    const liveSpan=normalizeAngle(arcDirection*(angleAt(i+arcDirection*(arcSkip+1))-angleAt(i)))
    let span=liveSpan
    for(let distance=1;distance<ordered.length;distance++) {
      const nextId=ordered[(i+arcDirection*distance+ordered.length)%ordered.length].id
      const next=activeRound.stitches.find(st=>st.id!==selectedForLift.id && !st.slipTransition && st.foundationIds?.includes(nextId))
      if(!next) continue
      const savedSpan=normalizeAngle(arcDirection*(next.angle-start))
      const liveAnchorSpan=normalizeAngle(arcDirection*(angleAt(i+arcDirection*distance)-angleAt(i)))
      if(savedSpan>0 && liveAnchorSpan>0) span=savedSpan*Math.min(1,liveSpan/liveAnchorSpan)
      break
    }
    span*=arcDirection
    const chain=stitchLibrary.find(x=>x.kind==='chain'); if(!chain)return
    const arcId=crypto.randomUUID()
    const stitches:Stitch[]=Array.from({length:arcCount},(_,j)=>({id:crypto.randomUUID(),kind:'chain',symbol:chain.symbol,angle:normalizeAngle(start+span*(j+1)/(arcCount+1)),stitchCount:1,foundationCount:0,arcId,arcSkipped:j===0?arcSkip:0}))
    setRounds(rs=>rs.map(r=>r.id===activeRound.id?{...r,stitches:[...r.stitches,...stitches]}:r));setDraftIds([...draftIds,...stitches.map(x=>x.id)])
  }
  function moveChains(angle:number){
    const chosen=activeRound.stitches.filter(x=>draftIds.includes(x.id)&&x.kind==='chain');if(!chosen.length)return
    const delta=angle-chosen[0].angle
    setRounds(rs=>rs.map(r=>r.id===activeRound.id?{...r,stitches:r.stitches.map(x=>chosen.some(c=>c.id===x.id)?{...x,angle:normalizeAngle(x.angle+delta)}:x)}:r));setMoving(false)
  }

  function addRound() {
    if (rounds.length >= MAX_ROUNDS) {
      return
    }

    const lastRound = rounds[rounds.length - 1]

    const newRound: CrochetRound = {
      id: crypto.randomUUID(),
      number: lastRound.number + 1,
      radius: lastRound.radius + 45,
      lift: {
        enabled: true,
        chainCount: 3,
        replacesFirstStitch: true,
      },
      layout: {
        positionCount: 0,
        startAngle: -90,
      },
      stitches: [],
    }

    setRounds(current => [...current, newRound])
    setActiveRoundId(newRound.id)
  }


  function updatePositionCount(value: number) {
    setRounds(current =>
      current.map(round =>
        round.id === activeRoundId
          ? {
              ...round,
              layout: {
                ...round.layout,
                positionCount: value,
              },
            }
          : round
      )
    )
  }

  function updateOrientation(value: SymbolOrientation) {
    setOrientation(value)
  }

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.target instanceof HTMLElement && (event.target.closest('input, select, textarea, [contenteditable=true]'))) return
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.code === 'KeyZ') { event.preventDefault(); undoLastAction(); return }
      if (event.key === 'Escape') { clearSelection(); return }
      if (event.key === 'Delete' && repeatEditing && draftIds.length) {
        event.preventDefault()
        if (window.confirm(`Удалить выбранные элементы (${draftIds.length})?`)) deleteStitches(draftIds)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  })

  return (
    <div className="app studio-ui">
      <header className="topbar">
        <div className="brand">
          <span className="brand-icon">✿</span>
          <span>Crochet Studio</span>
        </div>

        <div className="topbar-actions">
          <button disabled={busy} className="secondary-button" onClick={async()=>{if(await saveOrSwitch() && latest.current===saved.current)onHome()}}>← Мои схемы</button>
          <a className="help-link editor-help" href={import.meta.env.BASE_URL + 'guide.html'} target="_blank" rel="noopener noreferrer">Помощь ↗</a>
          <a className="help-link editor-help" href="https://docs.google.com/forms/d/e/1FAIpQLScBGryRJ77xh35_OVE0JbdfuC6P52j0sydEJlvhWo2yeQdtzg/viewform?usp=publish-editor" target="_blank" rel="noopener noreferrer">Обратная связь ↗</a>
          <span role="status">{busy?'Сохранение…':dirty && status==='Сохранено'?'Есть изменения':status}</span>
          <select disabled={busy} aria-label="Мои схемы" value={project.id} onChange={e=>{const target=projects.find(p=>p.id===e.target.value); if(target) void saveOrSwitch(target)}}>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <details className="project-menu"><summary>Схема ▾</summary><div className="project-menu-items">
          <button disabled={busy} className="secondary-button" onClick={()=>{const name=window.prompt('Название новой схемы','Новая схема')?.trim(); if(name) void saveOrSwitch(makeProject(name.slice(0,512),emptyScheme()))}}>Новая схема</button>
          <button disabled={busy} className="secondary-button" onClick={()=>{const name=window.prompt('Название схемы',project.name)?.trim(); if(name) void saveOrSwitch(undefined,name.slice(0,512))}}>Переименовать</button>
          <button disabled={busy} className="secondary-button" onClick={()=>fileInput.current?.click()}>Открыть файл</button>
          <input ref={fileInput} type="file" accept=".json,.txt,application/json" hidden onChange={e=>{const file=e.target.files?.[0]; e.target.value=''; if(file) void importFile(file)}}/>
          <button className="secondary-button" onClick={()=>exportProject({...project,scheme:currentScheme()})}>Сохранить в файл</button>
          <button disabled={busy} className="secondary-button" onClick={()=>{const name=window.prompt('Название копии',project.name+' — копия')?.trim();if(name)void saveOrSwitch(makeProject(name.slice(0,512),structuredClone(snapshot)))}}>Создать копию</button>
          <button disabled={busy} className="secondary-button" onClick={async()=>{if(window.confirm(`Удалить схему «${project.name}» без возможности отмены?`)){if(!await onRemove())window.alert('Не удалось удалить схему.')}}}>Удалить схему</button>
          </div></details>
          <button className="secondary-button" onClick={()=>setImageOptions(v=>!v)}>Экспорт изображения</button>
          <button disabled={busy} className="primary-button" onClick={saveScheme}>
            Сохранить
          </button>
        </div>
      </header>

      {imageOptions && <div className="export-overlay" onClick={()=>setImageOptions(false)}><section role="dialog" aria-modal="true" aria-label="Экспорт схемы" className="export-dialog" onClick={e=>e.stopPropagation()}>
        <header><h2>Экспорт схемы</h2><button onClick={()=>setImageOptions(false)} aria-label="Закрыть">×</button></header>
        <div className="export-body"><div className="export-settings">
          <label>Область <select value={branchOnly?'branch':'full'} onChange={e=>setBranchOnly(e.target.value==='branch')}><option value="full">Полная схема</option><option value="branch">Ветка раппорта</option></select></label>
          {branchOnly&&<label>Полных начальных рядов <input type="number" min={0} max={rounds.length} value={fullRows} onChange={e=>setFullRows(Math.max(0,Math.min(rounds.length,Math.trunc(Number(e.target.value)||0))))}/></label>}
          <label><input type="checkbox" checked={customRange} onChange={e=>{setCustomRange(e.target.checked);setLast(rounds.length)}}/> Выбрать диапазон рядов</label>
          {customRange&&<div className="export-range"><label>С <input type="number" min={1} max={rounds.length} value={first} onChange={e=>setFirst(Number(e.target.value))}/></label><label>По <input type="number" min={1} max={rounds.length} value={last} onChange={e=>setLast(Number(e.target.value))}/></label></div>}
          <label><input type="checkbox" checked={monochrome} onChange={e=>setMonochrome(e.target.checked)}/> Чёрно-белая схема</label>
          <label><input type="checkbox" checked={imageNumbers} onChange={e=>setImageNumbers(e.target.checked)}/> Номера рядов</label>
          {!branchOnly&&!monochrome&&<label><input type="checkbox" checked={imageHighlight} onChange={e=>setImageHighlight(e.target.checked)}/> Выделить раппорт цветом</label>}
          <label>Толщина линий: {thickness.toFixed(1)}× <input type="range" min={.5} max={2.5} step={.1} value={thickness} onChange={e=>setThickness(Number(e.target.value))}/></label>
          <label>Формат <select value={imageFormat} onChange={e=>setImageFormat(e.target.value as 'svg'|'png')}><option value="svg">SVG</option><option value="png">PNG</option></select></label>
          {imageFormat==='png'&&<label>Разрешение <select value={scale} onChange={e=>setScale(Number(e.target.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select><small>Для больших схем размер ограничивается автоматически.</small></label>}
        </div><div className="export-preview">{rangeError||previewError?<p role="alert">{rangeError||previewError}</p>:preview?<img src={preview} alt="Предпросмотр экспортируемой схемы"/>:<p>Подготовка предпросмотра…</p>}</div></div>
        <footer><button onClick={()=>setImageOptions(false)}>Закрыть</button><button className="primary-button" disabled={exporting||!!rangeError||!preview} onClick={()=>void saveImage()}>{exporting?'Экспорт…':'Скачать изображение'}</button></footer>
      </section></div>}

      <main className="workspace" inert={busy} style={{gridTemplateColumns: `${leftOpen?leftWidth:36}px ${leftOpen?6:0}px minmax(0,1fr) ${rightOpen?6:0}px ${rightOpen?rightWidth:36}px`}}>
        <aside className={`left-panel ${leftOpen?'':'panel-collapsed'}`}>
          <div className="panel-heading"><button title={leftOpen?'Свернуть инструменты':'Развернуть инструменты'} aria-expanded={leftOpen} onClick={()=>setLeftOpen(v=>!v)}>{leftOpen?'«':'»'}</button>{leftOpen && <h3>Инструменты</h3>}</div>
          <div hidden={!leftOpen}>
          <div className="mode-switch">
            <button aria-pressed={!repeatEditing} onClick={clearSelection}>✎ Рисовать</button>
            <button aria-pressed={repeatEditing} onClick={() => { clearSelection(); setRepeatEditing(true) }}>↖ Выделить</button>
          </div>

          <div className="stitch-list" hidden={repeatEditing}>
            {stitchLibrary.map(stitch => (
              <button
                key={stitch.kind}
                className={`stitch-item ${
                  selectedStitch.kind === stitch.kind
                    ? 'selected'
                    : ''
                }`}
                title={stitch.name}
                onClick={() => { clearSelection(); setSelectedStitch(stitch) }}
              >
                <span>
                  {stitch.svgPath && !failedSymbols.includes(stitch.svgPath) ? (
                    <img
                      src={stitch.svgPath}
                      draggable={false}
                      onError={() => markFailed(stitch.svgPath!)}
                      alt={stitch.name}
                      className="stitch-library-image"
                    />
                  ) : (
                    stitch.symbol
                  )}
                </span>
                <small>{stitch.name}</small>
              </button>
            ))}
          </div>

          <div className="selected-tool" hidden={repeatEditing}>
            <label>Выбранный инструмент</label>
            <strong>{selectedStitch.name}</strong>
          </div>

          <details className="selected-tool ui-details" open hidden={repeatEditing}><summary>Операция с петлёй</summary>
            <label htmlFor="operation-type" hidden={!supportsGroupedOperation}>Тип операции</label>
            <select
              id="operation-type" hidden={!supportsGroupedOperation}
              value={effectiveOperationType}
              disabled={!supportsGroupedOperation}
              onChange={event => setOperationType(event.target.value as StitchOperation['type'])}
            >
              <option value="single">Обычная петля</option>
              <option value="increase">Прибавка</option>
              <option value="decrease">Убавка</option>
            </select>
            {effectiveOperationType !== 'single' && (
              <>
                <label htmlFor="operation-count">Количество столбиков</label>
                <select
                  id="operation-count"
                  value={operationCount}
                  onChange={event => setOperationCount(Number(event.target.value) as 2 | 3 | 4 | 5)}
                >
                  {[2, 3, 4, 5].map(count => (
                    <option key={count} value={count}>{count}</option>
                  ))}
                </select>
              </>
            )}
            {previousRound && selectedStitch.kind === 'slipStich' && <><label>Назначение соединительной петли</label><select value={slipTransition ? 'transition' : 'normal'} onChange={e => setSlipTransition(e.target.value === 'transition')}><option value="transition">Переход по основанию</option><option value="normal">Обычная петля</option></select></>}
            {requiresFoundation && !transitionMode && effectiveOperationType !== 'decrease' && <>
              <label>Способ крепления</label>
              <select value={attachment} onChange={e=>setAttachment(e.target.value as 'loop' | 'arc')}><option value="loop">В петлю</option><option value="arc">Под арку</option></select>
              {underArc && <small>Нажми на любую ВП нужной арки.</small>}
            </>}
            {!supportsGroupedOperation && (
              <small>Для этого вида петли прибавки и убавки пока недоступны.</small>
            )}
            {transitionMode ? <small>Нажимай на петли основания для перехода. Новые петли не создаются.</small> : <small>
              Создаёт {effectiveOperationType === 'increase' ? operationCount : selectedStitch.stitchCount} п.;
              основание: {underArc ? 'целая арка' : effectiveOperationType === 'decrease' ? operationCount : selectedStitch.foundationCount}{underArc ? '' : ' п.'}
            </small>}
          </details>
            <details className="selected-tool repeat-panel ui-details" open>
            <summary>Раппорт и выделение · ряд {activeRound.number}</summary>
            {repeatEditing && <small>Нажимай на символы текущего ряда, чтобы выбрать или снять выделение.</small>}
            {activeRound.repeat && <button className="secondary-button" onClick={resetRoundRepeat}>Сбросить раппорт этого ряда</button>}
            {!repeatEditing ? <>
              {fragment && previousRound && <><small>Скопировано: {fragment.stitches.length} элементов ряда {fragment.sourceNumber}</small><button className="secondary-button" aria-pressed={pasteMode} onClick={()=>{setPendingIds([]);setPasteMode(v=>!v)}}>{pasteMode?'Отменить вставку':'Вставить фрагмент'}</button>{pasteMode && <small>Выбери начальную петлю основания по часовой стрелке.</small>}</>}
              <small>Раппорт — участок узора, который повторяется по кругу.</small><small>В раппорте: {activeRound.repeat?.stitchIds.length ?? 0} элементов</small>
              <button className="secondary-button" onClick={() => { setPendingIds([]); setDraftIds(activeRound.repeat?.stitchIds ?? []); setRepeatEditing(true) }}>{activeRound.repeat ? "Изменить выделение раппорта" : "Выбрать раппорт"}</button>
              <button className="secondary-button" onClick={() => { setPendingIds([]); setDraftIds([]); setRepeatEditing(true) }}>Выбрать элементы с нуля</button>
              {activeRound.repeat && <>
                {previousRound && <><label>Ширина раппорта (петель основания)</label><input type="number" min={1} max={Math.max(1,availableLoops.length)} value={repeatWidth || ''} onChange={e=>setRepeatWidth(e.target.value === '' ? 0 : Number(e.target.value))}/><small>Вмещается повторений: {Number.isInteger(repeatWidth) && repeatWidth > 0 ? Math.floor(availableLoops.length/repeatWidth) : '—'}</small></>}
                {previousRound && <>
                  {repeatEstimate ? <>
                    <small>Минимальная ширина по основаниям: {repeatEstimate.width} (привязано {repeatEstimate.linked})</small>
                    <button className="secondary-button" onClick={()=>setRepeatWidth(repeatEstimate.width)}>Применить минимальную ширину</button>
                    <small>Свободные петли на краях раппорта не учитываются автоматически.</small>
                  </> : <small>Нет достаточных привязок для расчёта ширины.</small>}
                  {suggestedWidth > 0 && <>
                    <small>По {repeatTotal} повторениям: {suggestedWidth} п. на раппорт; остаток {availableLoops.length-suggestedWidth*repeatTotal}.</small>
                    <button className="secondary-button" onClick={()=>setRepeatWidth(suggestedWidth)}>Применить ширину по числу повторений</button>
                  </>}
                  {repeatEstimate && repeatWidth < repeatEstimate.width && <small role="alert">Внимание: выбранная ширина меньше участка основания.</small>}
                  {repeatEstimate && suggestedWidth > 0 && suggestedWidth < repeatEstimate.width && <small role="alert">Выбранное число повторений не помещается по привязкам.</small>}
                  {Number.isInteger(repeatWidth) && repeatWidth > 0 && Number.isInteger(repeatTotal) && repeatTotal >= 2 && <small>Остаток основания: {availableLoops.length-repeatWidth*repeatTotal} п.</small>}
                </>}
                <label>Направление</label><select value={arcDirection} onChange={e=>setArcDirection(Number(e.target.value))}><option value={-1}>Против часовой</option><option value={1}>По часовой</option></select>
                <label>Всего повторений (включая исходный)</label>
                <input type="number" min={2} max={100} value={repeatTotal || ''} onChange={e=>setRepeatTotal(e.target.value === '' ? 0 : Number(e.target.value))}/>
                <button className="primary-button" onClick={duplicateRepeat}>Дублировать раппорт</button>
              </>}
            </> : <>
              {repeatEstimate && <small>Минимальная ширина выделения: {repeatEstimate.width} п. основания</small>}
              <small>Выбрано в ряду {activeRound.number}: {draftIds.length}</small>
              <button className="secondary-button" onClick={() => {setAreaMode(false); setDraftIds(activeRound.stitches.map(s=>s.id))}}>Выбрать весь ряд</button>
              <button className="secondary-button" aria-pressed={areaMode} onClick={()=>{setMoving(false);setAreaMode(v=>!v)}}>{areaMode ? 'Перейти к выбору кликом' : 'Выделить область'}</button>
              {areaMode && <small>Протяни прямоугольник мышью. Выделение добавляется к текущему.</small>}
              <button className="secondary-button" disabled={!draftIds.length || !previousRound} onClick={copyFragment}>Копировать фрагмент</button>
              <button className="primary-button" disabled={!draftIds.length} onClick={commitRepeat}>{activeRound.repeat ? "Сохранить выделение раппорта" : "Создать раппорт из выделения"}</button>
              <button className="secondary-button" disabled={!draftIds.length} onClick={() => { if(window.confirm(`Удалить выбранные элементы (${draftIds.length})?`)) deleteStitches(draftIds) }}>Удалить выбранные</button>
              <button className="secondary-button" onClick={clearSelection}>Отмена</button>
              {canLift && <details className="ui-details selection-action" open><summary>Столбик подъёма</summary><small>Замени выбранный столбик цепочкой подъёма без изменения числа петель ряда.</small>
              {liftBranchCount > 1 && <>
                <label>Ветвь для подъёма</label>
                <select value={Math.min(liftBranch, liftBranchCount - 1)} onChange={e => setLiftBranch(Number(e.target.value))}>
                  {Array.from({length: liftBranchCount}, (_, i) => <option key={i} value={i}>Ветвь {i + 1}</option>)}
                </select>
                <small>Номер выбранной ветви подсвечивается на схеме.</small>
              </>}
              <><label>Воздушных петель подъёма</label>
              <input type="number" min={1} max={8} value={liftCount} onChange={e => setLiftCount(Math.max(1, Math.min(8, Math.trunc(Number(e.target.value) || 1))))}/>
              <button className="secondary-button" disabled={!canLift} onClick={() => convertLift()}>Заменить выбранный столбик подъёмом</button>
              <button className="secondary-button" disabled={!selectedForLift?.liftChainCount} onClick={() => convertLift(true)}>Вернуть обычный столбик</button></>
              </details>}
              {previousRound && !selectedForLift?.slipTransition && selectedForLift?.foundationIds?.length && <details className="ui-details selection-action"><summary>Создать арку</summary><label>Число ВП</label><input type="number" min={1} max={20} value={arcCount} onChange={e=>setArcCount(Math.max(1,Math.min(20,Math.trunc(Number(e.target.value)||1))))}/><label>Пропустить петель основания</label><input type="number" min={0} max={Math.max(0,availableLoops.length-2)} value={arcSkip} onChange={e=>setArcSkip(Math.max(0,Math.min(availableLoops.length-2,Math.trunc(Number(e.target.value)||0))))}/><label>Направление арки</label><select value={arcDirection} onChange={e=>setArcDirection(Number(e.target.value))}><option value={-1}>Против часовой</option><option value={1}>По часовой</option></select><button className="secondary-button" onClick={createArc}>Создать арку после выбранного столбика</button></details>}
              {draftIds.length>0 && activeRound.stitches.filter(x=>draftIds.includes(x.id)).every(x=>x.kind==='chain') && <button className="secondary-button" onClick={()=>setMoving(true)}>{moving?'Нажми на окружность для перемещения':'Переместить выбранные ВП'}</button>}

            </>}
          </details>
          </div>
        </aside>
        <div className="panel-resizer" hidden={!leftOpen} role="separator" aria-label="Ширина инструментов" aria-orientation="vertical" tabIndex={0} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setLeftWidth(w=>Math.max(180,Math.min(420,w+(e.key==='ArrowRight'?10:-10))))}}} onPointerDown={e=>resizePanel(e,'left')}/>
        <section className="canvas-area">
          <div className="canvas-header">
            <div>
              <h2>Моя схема</h2>
              <p className="muted">Круговое вязание</p>
            </div>

            <span className="zoom-label">Ряд {activeRound.number} · {repeatEditing ? `Выделение: ${draftIds.length}` : 'Рисование'}</span>
          </div>

          <div className="zoom-toolbar" style={{flexWrap:'wrap'}}>
            <label>Вид <select value={branchView ? 'branch' : 'full'} onChange={e=>{clearSelection();setBranchView(e.target.value==='branch')}}><option value="full">Вся схема</option><option value="branch">Одна ветка</option></select></label>
            {branchView && <><label>Полных рядов <input type="number" min={0} max={rounds.length} style={{width:65}} value={branchFullRows} onChange={e=>{clearSelection();setBranchFullRows(Math.max(0,Math.min(rounds.length,Math.trunc(Number(e.target.value)||0))))}}/></label><label><input type="checkbox" checked={showAllBases} onChange={e=>{setPendingIds([]);setShowAllBases(e.target.checked)}}/> Все точки основания</label></>}

          </div>

          <div className="canvas-shell">
          <div className="canvas" ref={canvasRef}>
            <svg
              viewBox={`${canvasOrigin} ${canvasOrigin} ${canvasSize} ${canvasSize}`}
              className="round-chart"
              onDragStart={e => e.preventDefault()}
              xmlns="http://www.w3.org/2000/svg"
              style={{
                      width: `${renderedSize}px`,
                      height: `${renderedSize}px`,
                    }}
            >
              {rounds.map(round => (
                <g key={round.id}>
                  <circle data-editor-only="true"
                    cx="300"
                    cy="300"
                    r={round.radius}
                    className={
                      activeRoundId === round.id
                        ? 'active-circle'
                        : 'chart-circle'
                    }
                    pointerEvents="none"
                  />

                  {round.id === rounds[0].id && (
                    <circle data-editor-only="true" cx="300" cy="300" r={round.radius} fill="none" stroke="transparent" strokeWidth="14" pointerEvents="stroke" style={{ cursor: 'pointer' }} onClick={() => setActiveRoundId(round.id)} />
                  )}

                  {Array.from(
                    { length: round.id === rounds[0].id && activeRound.id === round.id ? round.layout.positionCount : 0 },
                    (_, index) => {
                      const angle = getPositionAngle(
                        index,
                        round.layout.positionCount,
                        round.layout.startAngle
                      )

                      const point = getCircularPosition(
                        300,
                        300,
                        round.radius,
                        angle
                      )

                      const occupied = round.stitches.some(
                        stitch =>
                          Math.abs(
                            normalizeAngle(stitch.angle - angle)
                          ) < 0.01
                      )

                      return (
                        <circle data-editor-only="true"
                          key={index}
                          cx={point.x}
                          cy={point.y}
                          r={occupied ? 3 : 5}
                          className="chart-position"
                          onClick={() => {
                            if (activeRoundId === round.id) {
                              addStitch(index)
                            } else {
                              setActiveRoundId(round.id)
                            }
                          }}
                        />
                      )
                    }
                  )}

                  {round.stitches.map(stitch => {
                    const originalPoint = getCircularPosition(
                      300,
                      300,
                      round.radius,
                      stitch.angle
                    )

                    const shortSymbol = stitch.kind === 'chain' || stitch.kind === 'slipStich'
                    const transitionPoint = stitch.slipTransition ? geometry.allLoops.get(stitch.foundationIds?.[0] ?? '') : undefined
                    const point = transitionPoint ?? (shortSymbol
                      ? geometry.loopsByRound.get(round.id)?.find(loop => loop.stitchId === stitch.id) ?? originalPoint
                      : originalPoint)

                    const rotation = stitch.slipTransition ? Math.atan2(point.y-300,point.x-300)*180/Math.PI+90 : getSymbolRotation(
                      shortSymbol ? Math.atan2(point.y-300,point.x-300)*180/Math.PI : stitch.angle,
                      orientation
                    )

                    // Получаем SVG-путь из единой библиотеки
                    const symbolFile = stitchLibrary.find(
                      item => item.kind === stitch.kind
                    )?.svgPath

                    const operation = stitch.operation
                    const canDrawGroup = symbolFile && operation &&
                      operation.type !== 'single' &&
                      ['singleCrochet', 'halfDoubleCrochet', 'doubleCrochet', 'trebleCrochet'].includes(stitch.kind)

                    const linkedBranches = geometry.branchesByStitch.get(stitch.id)
                    return (
                      <g key={stitch.id} visibility={isVisibleStitch(round, stitch) ? undefined : "hidden"} data-stitch="true" data-round={round.number} data-source={round.repeat?.stitchIds.includes(stitch.id) ? "true" : "false"}>
                        {(round.id === activeRound.id ? markedIds.has(stitch.id) : round.repeat?.stitchIds.includes(stitch.id)) && (linkedBranches?.length ? linkedBranches.map((b,i) => <line data-editor-only="true" data-rapport-highlight="true" key={i} x1={b.base.x} y1={b.base.y} x2={b.tip.x} y2={b.tip.y} stroke={repeatEditing && round.id === activeRound.id ? "#3988b8" : "#D18A35"} strokeWidth="13" strokeOpacity={repeatEditing && round.id !== activeRound.id ? .10 : .35} strokeLinecap="round" pointerEvents="none"/>) : <circle data-editor-only="true" data-rapport-highlight="true" cx={point.x} cy={point.y} r="15" fill={repeatEditing && round.id === activeRound.id ? "#3988b8" : "#D18A35"} opacity={repeatEditing && round.id !== activeRound.id ? .10 : .35} pointerEvents="none"/>)}
                        {round.repeat?.stitchIds.includes(stitch.id) && (linkedBranches?.length ? linkedBranches.map((b,i)=><line key={`export-${i}`} data-editor-only="true" data-export-highlight="true" display="none" x1={b.base.x} y1={b.base.y} x2={b.tip.x} y2={b.tip.y} stroke="#D18A35" strokeWidth="13" strokeOpacity={.35} strokeLinecap="round"/>):<circle data-editor-only="true" data-export-highlight="true" display="none" cx={point.x} cy={point.y} r="15" fill="#D18A35" opacity={.35}/>)}
                        <title>{`${stitchLibrary.find(item => item.kind === stitch.kind)?.name ?? stitch.symbol} — ${stitch.operation?.type === 'increase' ? 'прибавка' : stitch.operation?.type === 'decrease' ? 'убавка' : 'обычная петля'} ×${stitch.operation?.count ?? 1}`}</title>
                        {linkedBranches?.length ? (
                          <g pointerEvents="none">
                            {linkedBranches.map((branch, i) => (
                              <g key={i} transform={branchTransform(branch)}>
                                {stitch.liftChainCount && i === (stitch.liftBranchIndex ?? 0) ? (
                                  Array.from({length: stitch.liftChainCount}, (_, j) => <ellipse key={j} cx="0" cy={-40 * (j + .5) / stitch.liftChainCount!} rx="4" ry={18 / stitch.liftChainCount!} fill="none" stroke="#245C45" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />)
                                ) : symbolFile && !failedSymbols.includes(symbolFile) ? (
                                  <image href={symbolFile} x={-20} y={-40} width="40" height="40" preserveAspectRatio="xMidYMid meet" className="stitch-symbol-image" onError={() => markFailed(symbolFile)} />
                                ) : <FallbackSymbol kind={stitch.kind}/>}
                              </g>
                            ))}
                          </g>
                        ) : (
                          <g transform={`translate(${point.x} ${point.y}) rotate(${rotation})`} pointerEvents="none">
                            {stitch.slipTransition ? <g transform="translate(0 -7)"><FallbackSymbol kind="slipStich"/></g> : stitch.kind === 'chain' ? <FallbackSymbol kind={stitch.kind}/> : symbolFile && !failedSymbols.includes(symbolFile) ? <image href={symbolFile} x={-20} y={shortSymbol ? -20 : -40} width="40" height="40" preserveAspectRatio="xMidYMid meet" className="stitch-symbol-image" onError={() => markFailed(symbolFile)}/> : shortSymbol ? <FallbackSymbol kind={stitch.kind}/> : <text textAnchor="middle" dominantBaseline="middle" className="stitch-symbol">{stitch.symbol}</text>}
                          </g>
                        )}
                        {!canDrawGroup && stitch.operation && stitch.operation.type !== 'single' && (
                          <text
                            x={point.x + 14}
                            y={point.y - 34}
                            fontSize="12"
                            fontWeight="bold"
                            fill="#245C45"
                            textAnchor="middle"
                            pointerEvents="none"
                          >
                            {stitch.operation.type === 'increase' ? '+' : '−'}{stitch.operation.count}
                          </text>
                        )}
                      </g>
                    )
                  })}


                </g>
              ))}

              {rounds.slice(1).map(round => (
                <circle data-editor-only="true" key={`hit-${round.id}`} cx="300" cy="300" r={round.radius}
                  fill="none" stroke="transparent" strokeWidth="14" pointerEvents="stroke" style={{ cursor: 'pointer' }}
                    onClick={event => {
                      if (round.id === activeRound.id && previousRound && (moving || selectedStitch.kind === 'chain')) {
                        const svg = event.currentTarget.ownerSVGElement
                        const matrix = svg?.getScreenCTM()
                        if (!svg || !matrix) return
                        const point = svg.createSVGPoint()
                        point.x = event.clientX
                        point.y = event.clientY
                        const local = point.matrixTransform(matrix.inverse())
                        if(moving) moveChains(Math.atan2(local.y-300,local.x-300)*180/Math.PI)
                        else addChainAtPoint(local.x, local.y)
                      } else setActiveRoundId(round.id)
                    }}
                />
              ))}

              {rounds.map(round => {
                const labelPosition = (stitches: Stitch[]) => {
                  const lift = stitches.find(st => !!st.liftChainCount)
                  const stitch = lift ?? stitches.find(st => !st.slipTransition)
                  if (!stitch) return { x: 300, y: 300 - round.radius + 17, anchor: 'middle' as const }
                  const branch = geometry.branchesByStitch.get(stitch.id)?.[lift?.liftBranchIndex ?? 0]
                  const point = branch ? { x: (branch.base.x + branch.tip.x)/2, y: (branch.base.y + branch.tip.y)/2 } : getCircularPosition(300, 300, round.radius, stitch.angle)
                  const angle = stitch.angle * Math.PI / 180
                  const dx = Math.sin(angle), dy = -Math.cos(angle)
                  return { x: point.x + dx*9, y: point.y + dy*9, anchor: dx < -.2 ? 'end' as const : dx > .2 ? 'start' as const : 'middle' as const }
                }
                const full = labelPosition(round.stitches)
                const source = labelPosition(round.stitches.filter(st => round.repeat?.stitchIds.includes(st.id)))
                const visible = labelPosition(round.stitches.filter(st => isVisibleStitch(round, st)))
                return <text data-editor-only="true" data-round-number={round.number} key={`number-${round.id}`}
                  data-full-x={full.x} data-full-y={full.y} data-full-anchor={full.anchor}
                  data-branch-x={source.x} data-branch-y={source.y} data-branch-anchor={source.anchor}
                  x={visible.x} y={visible.y} textAnchor={visible.anchor} dominantBaseline="central"
                  className="round-number" style={{ cursor: 'pointer', pointerEvents: 'all', stroke: 'white', strokeWidth: 3, paintOrder: 'stroke fill', fontWeight: 'bold' }}
                  onClick={() => setActiveRoundId(round.id)}>{round.number}</text>
              })}

              {repeatEditing && !moving && <rect data-editor-only="true" x={canvasOrigin} y={canvasOrigin} width={canvasSize} height={canvasSize} fill="transparent" style={{cursor:areaMode?'crosshair':'pointer',touchAction:'none'}}
                onPointerDown={event=>{
                  if(event.button!==0) return
                  const svg=event.currentTarget.ownerSVGElement; if(!svg)return
                  const p=localPoint(svg,event.clientX,event.clientY);if(!p)return
                  if(!areaMode){pickNearest(p);return}
                  event.currentTarget.setPointerCapture(event.pointerId)
                  dragStart.current=p;setSelectionBox({start:p,end:p})
                }}
                onPointerMove={event=>{
                  const svg=event.currentTarget.ownerSVGElement;if(!svg||!dragStart.current)return
                  const p=localPoint(svg,event.clientX,event.clientY);if(p)setSelectionBox({start:dragStart.current,end:p})
                }}
                onPointerUp={event=>{
                  const svg=event.currentTarget.ownerSVGElement;const start=dragStart.current
                  if(svg&&start){const p=localPoint(svg,event.clientX,event.clientY);if(p)selectArea(start,p)}
                  dragStart.current=null;setSelectionBox(null)
                }}
                onPointerCancel={()=>{dragStart.current=null;setSelectionBox(null)}} />}
              {selectionBox && <rect data-editor-only="true" x={Math.min(selectionBox.start.x,selectionBox.end.x)} y={Math.min(selectionBox.start.y,selectionBox.end.y)} width={Math.abs(selectionBox.end.x-selectionBox.start.x)} height={Math.abs(selectionBox.end.y-selectionBox.start.y)} fill="#3988b8" fillOpacity={.12} stroke="#3988b8" strokeDasharray="5 3" pointerEvents="none"/>}
              {repeatEditing && selectedForLift && liftBranchCount > 1 && geometry.branchesByStitch.get(selectedForLift.id)?.map((b,i) => {
                const fraction = selectedForLift.operation?.type === 'decrease' ? .12 : .88
                const x = b.base.x + (b.tip.x-b.base.x)*fraction
                const y = b.base.y + (b.tip.y-b.base.y)*fraction
                return <g data-editor-only="true" key={`lift-label-${i}`} pointerEvents="none">
                  <circle cx={x} cy={y} r="7" fill={i === liftBranch ? '#D18A35' : '#245C45'}/>
                  <text x={x} y={y+3} fontSize="9" textAnchor="middle" fill="white">{i+1}</text>
                </g>
              })}
              {!repeatEditing && previousRound && availableLoops.filter(loop => !branchView || showAllBases || visibleFoundationIds.has(loop.stitchId)).map(loop => (
                <circle data-editor-only="true" key={loop.id} cx={loop.x} cy={loop.y}
                  r={underArc && arcOf(loop) ? 7 : pendingIds.includes(loop.id) ? 6 : 4}
                  fill={underArc && arcOf(loop) ? '#D18A35' : pendingIds.includes(loop.id) ? '#D18A35' : usedFoundationIds.has(loop.id) ? '#245C45' : '#B5CCB9'}
                  stroke="#245C45" strokeWidth="1.2" style={{ cursor: pasteMode || requiresFoundation ? 'pointer' : 'default' }} pointerEvents={pasteMode || (requiresFoundation && (!underArc || !!arcOf(loop))) ? 'auto' : 'none'}
                  onClick={() => selectFoundation(loop)}>
                  <title>{usedFoundationIds.has(loop.id) ? 'Петля основания уже использована (можно выбрать повторно)' : 'Выбрать петлю основания'}</title>
                </circle>
              ))}
              <circle data-editor-only="true"
                cx="300"
                cy="300"
                r="5"
                className="center-point"
              />
            </svg>
          </div>

          <div className="zoom-toolbar floating-zoom">
            <button onClick={() => setZoom(z => Math.max(25, z - 5))}>
              −
            </button>

            <span>Масштаб: {zoom}%</span>

            <button onClick={() => setZoom(z => Math.min(500, z + 5))}>
              +
            </button>

            <button onClick={() => setZoom(100)}>
              100%
            </button>
          </div>
          </div>
          <div className="canvas-footer">
            <span>Выбран ряд: {activeRound.number}</span>
            {requiresFoundation && <span>{transitionMode ? 'Выбирай петли для перехода' : underArc ? 'Выбери арку предыдущего ряда' : availableLoops.length ? `Выбери петли основания: ${pendingIds.length}/${requiredCount}` : 'Сначала размести петли предыдущего ряда.'} {pendingIds.length > 0 && <button onClick={() => setPendingIds([])}>Отменить выбор</button>}</span>}
            {previousRound && !requiresFoundation && <span>Для воздушной петли нажми на окружность активного ряда.</span>}
            <span>Всего рядов: {rounds.length}</span>
          </div>
        </section>

        <div className="panel-resizer" hidden={!rightOpen} role="separator" aria-label="Ширина свойств" aria-orientation="vertical" tabIndex={0} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setRightWidth(w=>Math.max(180,Math.min(420,w+(e.key==='ArrowLeft'?10:-10))))}}} onPointerDown={e=>resizePanel(e,'right')}/>
        <aside className={`right-panel ${rightOpen?'':'panel-collapsed'}`}>
          <div className="panel-heading"><button title={rightOpen?'Свернуть свойства':'Развернуть свойства'} aria-expanded={rightOpen} onClick={()=>setRightOpen(v=>!v)}>{rightOpen?'»':'«'}</button>{rightOpen && <h3>Свойства</h3>}</div>
          <div hidden={!rightOpen}>

          <h3>Свойства ряда {activeRound.number}</h3>
          <details className="ui-details stats-details" open><summary>Статистика ряда</summary><div className="stats-grid">

          <div className="property">
            <label>Активный ряд</label>
            <strong>{activeRound.number}</strong>
          </div>

          <div className="property">
            <label>Размещено символов</label>
            <strong>{statistics.symbolCount}</strong>
          </div>

          <div className="property">
            <label>Провязано элементов</label>
            <strong>{statistics.workedCount}</strong>
          </div>

          <div className="property">
            <label>Задействовано петель основания</label>
            <strong>{statistics.foundationCount}</strong>
          </div>

          <div className="property">
            <label>Создано петель</label>
            <strong>{statistics.stitchCount}</strong>
          </div>

          <div className="property">
            <label>{previousRound ? 'Доступно петель основания' : 'Количество позиций'}</label>
            {previousRound ? <strong>{availableLoops.length}</strong> : <input
              type="number"
              min="1"
              max="120"
              value={activeRound.layout.positionCount}
              onChange={event =>
                updatePositionCount(
                  Math.max(
                    1,
                    Math.min(120, Number(event.target.value) || 1)
                  )
                )
              }
            />}
          </div>

          {previousRound && <div className="property"><label>Пропущено петель (в арках)</label><strong>{activeRound.stitches.reduce((n,s)=>n+(s.arcSkipped??0),0)}</strong></div>}
          {previousRound && <div className="property"><label>Уникальных петель основания использовано</label><strong>{usedFoundationIds.size} / {availableLoops.length}</strong></div>}

          </div></details>
          <div className="property">
            <label>Ориентация символов</label>
            <select
              value={orientation}
              onChange={event =>
                updateOrientation(
                  event.target.value as SymbolOrientation
                )
              }
            >
              <option value="upright">Вертикальная</option>
              <option value="radial">Радиальная</option>
              <option value="tangential">По касательной</option>
            </select>
          </div>

          <button
            className="primary-button full-button"
            onClick={addRound}
            disabled={rounds.length >= MAX_ROUNDS}
          >
            + Добавить ряд
          </button>

          <button
            className="secondary-button full-button"
            onClick={undoLastAction}
            disabled={!history.length}
          >
            Отменить последнее действие
          </button>

          <details className="round-list ui-details" open>
            <summary>Все ряды</summary>

            {rounds.map(round => (
              <button
                key={round.id}
                className={`round-item ${
                  activeRoundId === round.id
                    ? 'round-selected'
                    : ''
                }`}
                onClick={() => setActiveRoundId(round.id)}
              >
                <span>Ряд {round.number}</span>
                <strong>{round.stitches.length}</strong>
              </button>
            ))}
          </details>
          </div>
        </aside>
      </main>
    </div>
  )
}

export default App
