export type ImageOptions = { fullRows:number; branch:boolean; numbers:boolean; highlight:boolean; first:number; last:number; monochrome:boolean; thickness:number; scale:number }
export async function prepareSchemeImage(source: SVGSVGElement, options: ImageOptions) {
  const {fullRows,branch,numbers,highlight,first,last,monochrome,thickness}=options
  const svg = source.cloneNode(true) as SVGSVGElement
  svg.querySelectorAll('[data-stitch]').forEach(n=>n.removeAttribute('visibility'))
  svg.querySelectorAll('[data-editor-only]').forEach(n=>{
    if(!branch && highlight && n.hasAttribute('data-export-highlight')) { n.removeAttribute('display'); n.removeAttribute('data-editor-only'); return }
    if(numbers && n.hasAttribute('data-round-number')) {
      n.removeAttribute('class'); n.removeAttribute('style'); n.removeAttribute('data-editor-only');
      n.setAttribute('font-family','Arial, sans-serif'); n.setAttribute('font-size','13'); n.setAttribute('font-weight','bold'); n.setAttribute('fill','#245C45'); n.setAttribute('stroke','white'); n.setAttribute('stroke-width','3'); n.setAttribute('paint-order','stroke fill');
      const prefix = branch && Number(n.getAttribute('data-round-number')) > fullRows ? 'data-branch-' : 'data-full-';
      for (const [key, attr] of [['x','x'],['y','y'],['anchor','text-anchor']]) {
        const value = n.getAttribute(prefix + key); if(value !== null) n.setAttribute(attr,value);
      }
      for (const attr of ['x','y','anchor']) { n.removeAttribute('data-full-'+attr); n.removeAttribute('data-branch-'+attr); }
      return
    }
    n.remove()
  })
  if(branch) svg.querySelectorAll<SVGGElement>('[data-stitch]').forEach(n=>{if(Number(n.dataset.round)>fullRows && n.dataset.source!=='true') n.remove()})
  svg.querySelectorAll('[data-round],[data-round-number]').forEach(n=>{const r=Number(n.getAttribute('data-round')??n.getAttribute('data-round-number'));if(r<first||r>last)n.remove()})
  svg.removeAttribute('style'); svg.removeAttribute('class')
  const images = [...svg.querySelectorAll('image')]
  const embedded = new Map<string,Promise<string>>()
  await Promise.all(images.map(async n=>{
    const href=n.getAttribute('href'); if(!href)return
    if(!embedded.has(href)) embedded.set(href,(async()=>{const response=await fetch(href);if(!response.ok)throw new Error('Не удалось загрузить символ');const blob=await response.blob();return await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(r.error);r.readAsDataURL(blob)})})())
    const data=await embedded.get(href)!
    if(thickness===1 && !monochrome){n.setAttribute('href',data);return}
    const raw=await (await fetch(data)).text()
    const doc=new DOMParser().parseFromString(raw,'image/svg+xml')
    if(doc.querySelector('parsererror'))throw new Error('Некорректный SVG символа')
    styleSymbols(doc.documentElement,thickness,monochrome)
    n.setAttribute('href','data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(doc)))
  }))
  styleSymbols(svg,thickness,monochrome)
  svg.style.position='fixed';svg.style.left='-100000px';svg.style.top='0';document.body.append(svg)
  let bounds: DOMRect
  try {bounds=svg.getBBox()} finally {svg.remove();svg.removeAttribute('style')}
  const w=Math.max(1,bounds.width+40),h=Math.max(1,bounds.height+40)
  svg.setAttribute('viewBox',`${bounds.x-20} ${bounds.y-20} ${w} ${h}`);svg.setAttribute('width',String(w));svg.setAttribute('height',String(h))
  const bg=document.createElementNS('http://www.w3.org/2000/svg','rect');bg.setAttribute('x',String(bounds.x-20));bg.setAttribute('y',String(bounds.y-20));bg.setAttribute('width',String(w));bg.setAttribute('height',String(h));bg.setAttribute('fill','white');svg.prepend(bg)
  const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'})
  return {blob,w,h}
}
function styleSymbols(root: Element, thickness:number, monochrome:boolean){
  root.querySelectorAll('path,line,ellipse,circle,polyline,polygon,rect,text,g').forEach(n=>{
    if(n.hasAttribute('data-round-number')||n.hasAttribute('data-export-highlight'))return
    const style=(n as SVGElement).style
    const stroke=style.stroke||n.getAttribute('stroke')||''
    const fill=style.fill||n.getAttribute('fill')||''
    if(stroke && stroke!=='none' && stroke!=='transparent'){
      const width=style.strokeWidth||n.getAttribute('stroke-width')||'1'
      if(Number.isFinite(parseFloat(width)))style.strokeWidth=String(parseFloat(width)*thickness)
      if(monochrome)style.stroke='#111'
    }
    if(monochrome && fill && fill!=='none' && fill!=='white' && fill!=='#ffffff' && fill!=='transparent')style.fill='#111'
  })
}
export async function exportSchemeImage(source:SVGSVGElement,name:string,format:'svg'|'png',options:ImageOptions){
  const {blob,w,h}=await prepareSchemeImage(source,options)
  const {branch}=options
  let result=blob
  if(format==='png'){
    const url=URL.createObjectURL(blob)
    try {const img=new Image();img.src=url;await img.decode();const scale=Math.min(options.scale,8192/Math.max(w,h),Math.sqrt(32000000/(w*h)));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(w*scale));canvas.height=Math.max(1,Math.ceil(h*scale));const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas недоступен');ctx.drawImage(img,0,0,canvas.width,canvas.height);result=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Не удалось создать PNG')),'image/png'))} finally {URL.revokeObjectURL(url)}
  }
  const url=URL.createObjectURL(result);const a=document.createElement('a');a.href=url;a.download=(name.replace(/[\\/:*?"<>|]/g,'_')||'scheme')+(branch?'-branch':'')+'.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
