import type { CrochetRound, SymbolOrientation } from './crochetTypes'
export type SavedScheme = { rounds: CrochetRound[]; activeRoundId: string; orientation: SymbolOrientation; zoom: number }
export type Project = { id: string; name: string; scheme: SavedScheme; updatedAt?: number }
export type Library = { version: 1; activeId: string; projects: Project[] }
const KEY = 'crochet-studio.library.v1'
const LEGACY = 'crochet-studio.project.v1'
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 512
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e9
const integer = (v: unknown, min: number, max: number) => num(v) && Number.isInteger(v) && v >= min && v <= max
const ids = (v: unknown) => Array.isArray(v) && v.length <= 100000 && v.every(str)
export function validateScheme(v: unknown): SavedScheme {
  if (!object(v) || !Array.isArray(v.rounds) || !v.rounds.length || v.rounds.length > 100 || !str(v.activeRoundId) || !['radial','upright','tangential'].includes(String(v.orientation)) || !integer(v.zoom,25,500)) throw new Error('Некорректные параметры схемы')
  const roundIds = new Set<string>(), stitchIds = new Set<string>()
  let total = 0, totalLinks = 0
  for (const r of v.rounds) {
    if (!object(r) || !str(r.id) || roundIds.has(r.id) || !integer(r.number,1,100) || !num(r.radius) || r.radius <= 0 || !object(r.layout) || !integer(r.layout.positionCount,0,10000) || !num(r.layout.startAngle) || !object(r.lift) || typeof r.lift.enabled !== 'boolean' || typeof r.lift.replacesFirstStitch !== 'boolean' || !integer(r.lift.chainCount,0,100) || !Array.isArray(r.stitches)) throw new Error('Некорректный ряд')
    roundIds.add(r.id); total += r.stitches.length
    if (total > 100000) throw new Error('Слишком много элементов')
    for (const s of r.stitches) {
      if (!object(s) || !str(s.id) || stitchIds.has(s.id) || !['chain','singleCrochet','halfDoubleCrochet','doubleCrochet','trebleCrochet','slipStich','custom'].includes(String(s.kind)) || !str(s.symbol) || !num(s.angle) || !integer(s.stitchCount,0,5) || !integer(s.foundationCount,0,10000)) throw new Error('Некорректная петля')
      stitchIds.add(s.id)
      if (s.operation !== undefined && (!object(s.operation) || !(s.operation.type === 'single' ? s.operation.count === 1 : ['increase','decrease'].includes(String(s.operation.type)) && integer(s.operation.count,2,5)))) throw new Error('Некорректная операция')
      if (s.foundationIds !== undefined) {
        if (!ids(s.foundationIds) || !Array.isArray(s.foundationIds) || s.foundationIds.length > 10000) throw new Error('Некорректные основания')
        totalLinks += s.foundationIds.length
        if (totalLinks > 500000) throw new Error('Слишком много связей между петлями')
      }
      for (const k of ['arcId','foundationArcId','repeatCopyOf']) if (s[k] !== undefined && !str(s[k])) throw new Error('Некорректная связь')
      // The editor supports up to 8 lift chains and 5 branches per stitch.
      // Enforce the same bounds for imported files to prevent enormous SVG groups.
      if (s.liftChainCount !== undefined && !integer(s.liftChainCount,0,8)) throw new Error('Некорректное число петель подъёма (допустимо 0–8)')
      if (s.liftBranchIndex !== undefined && !integer(s.liftBranchIndex,0,4)) throw new Error('Некорректный индекс ветви подъёма')
      if (s.arcSkipped !== undefined && !integer(s.arcSkipped,0,10000)) throw new Error('Некорректный параметр петли')
      if (s.slipTransition !== undefined && typeof s.slipTransition !== 'boolean') throw new Error('Некорректный переход')
    }
    if (r.repeat !== undefined && (!object(r.repeat) || !str(r.repeat.id) || !ids(r.repeat.stitchIds) || !integer(r.repeat.repeatCount,1,100) || !num(r.repeat.spacing) || (r.repeat.foundationWidth !== undefined && !integer(r.repeat.foundationWidth,0,10000)) || (r.repeat.direction !== undefined && ![-1,1].includes(Number(r.repeat.direction))))) throw new Error('Некорректный раппорт')
  }
  if (!roundIds.has(v.activeRoundId)) throw new Error('Активный ряд отсутствует')
  return v as SavedScheme
}
export function makeProject(name: string, scheme: SavedScheme): Project { return {id:crypto.randomUUID(),name,scheme,updatedAt:Date.now()} }
export function readLibrary(empty: SavedScheme): Library {
  const raw = localStorage.getItem(KEY)
  if (raw) {
    const v = JSON.parse(raw)
    if (!object(v) || v.version !== 1 || !Array.isArray(v.projects) || !v.projects.length || !str(v.activeId)) throw new Error('Некорректная библиотека')
    const seen = new Set<string>()
    for (const p of v.projects) { if (!object(p) || !str(p.id) || seen.has(p.id) || !str(p.name)) throw new Error('Некорректный проект'); seen.add(p.id); validateScheme(p.scheme) }
    if (!seen.has(v.activeId)) throw new Error('Активная схема отсутствует')
    return v as Library
  }
  const old = localStorage.getItem(LEGACY)
  const p = makeProject(old ? 'Моя схема' : 'Новая схема', old ? validateScheme(JSON.parse(old)) : empty)
  return {version:1,activeId:p.id,projects:[p]}
}
const DB = 'crochet-studio-projects-v1'
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,1)
    request.onupgradeneeded=()=>{request.result.createObjectStore('projects',{keyPath:'id'}); request.result.createObjectStore('meta')}
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(new Error('Закрой другие вкладки редактора'))
  })
}
export async function writeProjects(projects: Project[], activeId: string, deleteId?: string): Promise<void> {
  const db=await openDatabase()
  try { await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(['projects','meta'],'readwrite')
    tx.oncomplete=()=>resolve(); tx.onabort=()=>reject(tx.error ?? new Error('Сохранение отменено'))
    for(const p of projects) tx.objectStore('projects').put(p)
    if(deleteId) tx.objectStore('projects').delete(deleteId)
    tx.objectStore('meta').put(activeId,'activeId')
  }) } finally {db.close()}
}
async function loadProjectsInternal(empty: SavedScheme): Promise<Library> {
  const db=await openDatabase()
  let library: Library | null
  try { library=await new Promise<Library|null>((resolve,reject)=>{
    const tx=db.transaction(['projects','meta'],'readonly')
    const projects=tx.objectStore('projects').getAll(), active=tx.objectStore('meta').get('activeId')
    tx.onabort=()=>reject(tx.error)
    tx.oncomplete=()=>{
      if(!projects.result.length && !active.result) {resolve(null);return}
      try {
        const valid: Project[]=projects.result.filter((p: unknown)=>{try {if(!object(p)||!str(p.id)||!str(p.name))return false;validateScheme(p.scheme);return true}catch{return false}})
        if(!valid.length)throw new Error('Нет читаемых проектов; данные не удалены')
        if(valid.length!==projects.result.length) window.alert('Некоторые проекты повреждены и скрыты. Их данные не удалены.')
        resolve({version:1,projects:valid,activeId:valid.some(p=>p.id===active.result)?active.result:valid[0].id})
      }catch(e){reject(e)}
    }
  }) } finally {db.close()}
  if(library)return library
  const migrated=readLibrary(empty)
  await writeProjects(migrated.projects,migrated.activeId)
  return migrated
}
export async function importProjectFile(file: File): Promise<Project> {
  if (file.size > 20 * 1024 * 1024) throw new Error('Файл больше 20 МБ')
  return parseFile(await file.text(), file.name.replace(/\.[^.]+$/, ''))
}
export function parseFile(text: string, fallback: string): Project {
  const v: unknown = JSON.parse(text)
  if (object(v) && 'version' in v) {
    if (v.version !== 1 || v.format !== 'crochet-studio' || !str(v.name)) throw new Error('Неизвестный формат файла')
    return makeProject(v.name,validateScheme(v.scheme))
  }
  return makeProject(fallback.slice(0,512) || 'Импортированная схема',validateScheme(v))
}
export function exportProject(p: Project) {
  const url = URL.createObjectURL(new Blob([JSON.stringify({format:'crochet-studio',version:1,name:p.name,scheme:p.scheme},null,2)],{type:'application/json'}))
  const a = document.createElement('a'); a.href=url; a.download=(p.name.replace(/[\\/:*?"<>|]/g,'_') || 'scheme')+'.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000)
}
let loading: Promise<Library> | undefined
export function loadProjects(empty: SavedScheme): Promise<Library> {
  return loading ??= loadProjectsInternal(empty).finally(()=>{loading=undefined})
}
