/* GitHub Pages adapter: local-only document storage and browser PDF operations. */
(() => {
"use strict";
const docs = new Map(), pdfCache = new Map(), urls = new Map();
const dep = () => {
  if (!window.marked || !window.TurndownService) throw new Error("Editor libraries unavailable. Check your internet connection and reload.");
};
const pdfLib = async () => {
  const lib = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.mjs");
  lib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.mjs";
  return lib;
};
const db = new Promise((resolve,reject) => {
  const request = indexedDB.open("manuscript-desk-pages-v1",1);
  request.onupgradeneeded = () => request.result.createObjectStore("documents",{keyPath:"id"});
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function tx(mode, action) {
  const storeDb = await db;
  return new Promise((res,rej) => {
    const tr = storeDb.transaction("documents",mode), q = action(tr.objectStore("documents"));
    tr.oncomplete = () => res(q.result); tr.onerror = () => rej(tr.error); tr.onabort = () => rej(tr.error || Error("Storage transaction aborted"));
  });
}
const ready = tx("readonly",s=>s.getAll()).then(items=>items.forEach(d=>docs.set(d.id,d)));
// Check and write inside one transaction. A PDF export never replaces newer review notes.
async function persist(d,part="new",expected=null) {
  const storeDb = await db;
  let saved;
  await new Promise((resolve,reject)=>{
    const tr=storeDb.transaction("documents","readwrite"), store=tr.objectStore("documents");
    const check=store.get(d.id);
    tr.oncomplete=resolve;
    tr.onabort=()=>reject(tr.error||Object.assign(Error("Document changed in another tab. Save a copy of your edits before reloading."),{status:409}));
    check.onsuccess=()=>{
      const previous=check.result;
      if (part==="new") {
        if(previous){tr.abort();return;}
        saved=d;
      } else if(part==="review"){
        if(!previous||previous.review.revision!==expected){tr.abort();return;}
        saved={...previous,review:d.review};
      } else {
        if(!previous||previous.revision!==expected){tr.abort();return;}
        saved=part==="export" ? {...previous,revised:d.revised,revisedPages:d.revisedPages,exportRevision:d.exportRevision} :
          {...previous,markdown:d.markdown,revision:d.revision};
      }
      store.put(saved);
    };
  });
  docs.set(d.id,saved);
  return saved;
}
const escape = v => String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function blobURL(key,blob) { if (!urls.has(key)) urls.set(key,URL.createObjectURL(blob)); return urls.get(key); }
function assetURL(d,name) {
  const blob=d.assets?.[name]; return blob instanceof Blob ? blobURL(d.id+":"+name,blob) : "";
}
// Tokenize TeX before Markdown can consume underscores, backslashes and table delimiters.
let mathReady=false;
function enableMath() {
  if(mathReady)return;
  for(const display of [true,false]){
    marked.use({extensions:[{
      name:display?"blockFormula":"inlineFormula",level:display?"block":"inline",
      start(src){return src.indexOf(display?"$$":"$");},
      tokenizer(src){
        const hit=(display?/^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/:/^\$(?!\$)((?:\\.|[^$\n\\])+?)\$(?!\$)/).exec(src);
        if(hit)return {type:display?"blockFormula":"inlineFormula",raw:hit[0],formula:hit[1]};
      },
      renderer(token){
        return '<span data-formula="'+(display?"block":"inline")+'">'+escape(token.formula)+'</span>';
      }
    }]});
  }
  mathReady=true;
}
const allowed=new Set(("p div blockquote span del strike s sup sub strong b i em u a pre code br hr ul ol li h1 h2 h3 h4 h5 h6 figure figcaption img table thead tbody tfoot th tr td caption small mark kbd").split(" "));
function sanitize(html,d,math=true) {
  const template=document.createElement("template"); template.innerHTML=html;
  const nodes=[...template.content.querySelectorAll("*")];
  for(const el of nodes) {
    if(!math && el.localName==="math"){
      // Keep only the TeX annotation for Markdown conversion.
      const formula=document.createElement("span");
      formula.dataset.savedMath=el.getAttribute("display")==="block"?"block":"inline";
      formula.textContent=el.querySelector('annotation[encoding="application/x-tex"]')?.textContent||el.textContent;
      el.replaceWith(formula); continue;
    }
    if(!allowed.has(el.localName)||el.namespaceURI!=="http://www.w3.org/1999/xhtml"){el.remove();continue;}
    for(const attr of [...el.attributes]) {
      if(el.localName==="a" && attr.name==="href" && /^(https?:|mailto:|#)/i.test(attr.value))continue;
      if(el.localName==="img" && ["src","alt"].includes(attr.name))continue;
      if(el.localName==="span" && attr.name==="class" && /^review-(blue|red)$/.test(attr.value))continue;
      if(math && el.localName==="span" && attr.name==="data-formula" && /^(block|inline)$/.test(attr.value))continue;
      if(["rowspan","colspan"].includes(attr.name)&&/^\d{1,2}$/.test(attr.value))continue;
      el.removeAttribute(attr.name);
    }
    if (el.localName==="img") {
      const raw=el.getAttribute("src")||"";
      const src=assetURL(d,raw)||([...Object.keys(d.assets||{})].find(n=>assetURL(d,n)===raw)?raw:"");
      el.removeAttribute("src");
      if(src) { el.src=src; el.dataset.asset=Object.keys(d.assets||{}).find(n=>assetURL(d,n)===src)||raw; }
      else { const note=document.createElement("span"); note.textContent="[Image not imported: "+(el.alt||raw)+"]"; el.replaceWith(note); }
    }
  }
  if(math)for (const span of template.content.querySelectorAll("[data-formula]")){
    const tex=span.textContent, displayMode=span.dataset.formula==="block";
    const fail=()=>{const delimiter=displayMode?"$$":"$";span.textContent=delimiter+tex+delimiter;};
    if(!window.katex){fail();continue;}
    try{
      span.innerHTML=katex.renderToString(tex,{output:"mathml",displayMode,throwOnError:true,trust:false,maxSize:30});
      span.querySelector("math")?.setAttribute("contenteditable","false");
      span.replaceWith(...span.childNodes);
    }catch{fail();}
  }
  return template.innerHTML;
}
function blocks(d) {
  dep(); enableMath();
  let showing;
  const tokens=marked.lexer(d.markdown,{...marked.defaults,gfm:true}), out=[];
  for(let i=0;i<tokens.length;i++) {
    const t=tokens[i]; if(t.type==="space")continue;
    const html=sanitize(marked.parser([t],{...marked.defaults,gfm:true}),d);
    if(t.type==="heading"){
      const slug=t.text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu,"").trim().replace(/\s+/g,"-");
      if(showing && slug.startsWith(showing[1]))showing=null;
      showing=(d.showDeleted||[]).find(s=>slug.startsWith(s[0]))||showing;
    }
    const showDeleted=showing && t.type!=="heading" ? (showing[2]==="block"?"show-deleted-block":"show-deleted") : null;
    if(showDeleted&&!showing[1])showing=null;
    out.push({id:String(i),html,showDeleted,kind:t.type,editable:["paragraph","heading","text","html"].includes(t.type)&&!/^\s*<table/i.test(html)&&!/^\s*<p>\s*<img/i.test(html)});
  }
  return {tokens,out};
}
function payload(d) {
  return {id:d.id,title:d.title,markdown:d.markdown,revision:d.revision,pages:d.pages,hasExport:!!d.revised,
    revisedPages:d.revisedPages,exportStale:!!d.revised&&d.exportRevision!==d.revision,sourcePath:"Browser storage",blocks:blocks(d).out,warnings:d.warnings||[]};
}
function toMarkdown(html,d) {
  const safe=sanitize(html,d,false), service=new TurndownService({headingStyle:"atx",bulletListMarker:"-",codeBlockStyle:"fenced"});
  if(window.turndownPluginGfm)service.use(turndownPluginGfm.gfm);
  service.addRule("review-mark",{filter:n=>n.nodeName==="SPAN"&&(n.classList.contains("review-red")||n.classList.contains("review-blue")),replacement:(content,n)=>'<span class="'+(n.classList.contains("review-red")?"review-red":"review-blue")+'">'+content+'</span>'});
  service.addRule("review-delete",{filter:["del","s","strike"],replacement:content=>"<del>"+content+"</del>"});
  service.addRule("tex-math",{filter:n=>n.localName==="span"&&n.hasAttribute("data-saved-math"),replacement:(_,n)=>n.dataset.savedMath==="block"?"\n\n$$"+n.textContent+"$$\n\n":"$"+n.textContent+"$"});
  service.addRule("asset",{filter:"img",replacement:(_,n)=>"!["+n.getAttribute("alt")+"]("+(n.dataset.asset||"")+")"});
  return service.turndown(safe).trim();
}
async function pdf(d,version="original") {
  const key=d.id+":"+version+":"+(version==="revised"?d.exportRevision:"original");
  if(!pdfCache.has(key)) {
    const lib=await pdfLib(), source=version==="revised"?d.revised:d.original;
    if(!source) throw Error("No PDF for this version.");
    pdfCache.set(key,lib.getDocument({data:new Uint8Array(await source.arrayBuffer()),isEvalSupported:false}).promise);
  }
  return pdfCache.get(key);
}
async function drawPage(p,scale=1.4) {
  const vp=p.getViewport({scale}), canvas=document.createElement("canvas");canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);
  await p.render({canvasContext:canvas.getContext("2d"),viewport:vp}).promise;
  return {canvas,vp};
}
function matrix(a,b){return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];}
async function imagesOnPage(page,pnum,assets) {
  const lib=await pdfLib(), list=await page.getOperatorList(), O=lib.OPS, found=[], stack=[];
  let t=[1,0,0,1,0,0];
  for(let i=0;i<list.fnArray.length;i++) {
    const op=list.fnArray[i],a=list.argsArray[i];
    if(op===O.save)stack.push(t.slice());else if(op===O.restore)t=stack.pop()||t;else if(op===O.transform)t=matrix(t,a);
    else if(op===O.paintImageXObject||op===O.paintInlineImageXObject) {
      const pts=[[0,0],[1,0],[0,1],[1,1]].map(([x,y])=>[t[0]*x+t[2]*y+t[4],t[1]*x+t[3]*y+t[5]]), xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
      const box=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
      if(box[2]-box[0]>36&&box[3]-box[1]>36)found.push(box);
    }
  }
  if(!found.length)return [];
  const {canvas,vp}=await drawPage(page,1.5), output=[];
  for(let i=0;i<Math.min(found.length,30);i++) {
    const b=vp.convertToViewportRectangle(found[i]),x=Math.max(0,Math.floor(Math.min(b[0],b[2]))),y=Math.max(0,Math.floor(Math.min(b[1],b[3]))),w=Math.min(canvas.width-x,Math.ceil(Math.abs(b[2]-b[0]))),h=Math.min(canvas.height-y,Math.ceil(Math.abs(b[3]-b[1])));
    if(w<1||h<1)continue;
    const crop=document.createElement("canvas");crop.width=w;crop.height=h;crop.getContext("2d").drawImage(canvas,x,y,w,h,0,0,w,h);
    const name="figures/page-"+pnum+"-"+(i+1)+".png";assets[name]=await new Promise(r=>crop.toBlob(r,"image/png"));output.push("![Extracted figure, page "+pnum+"]("+name+")");crop.width=crop.height=1;
  }
  canvas.width=canvas.height=1;return output;
}
function pageText(items) {
  const lines=[]; let line=[],prev=null;
  for(const it of items) {
    if(!it.str)continue;
    if(prev&&Math.abs(it.transform[5]-prev.transform[5])>Math.max(2,prev.height*.38)){if(line.length)lines.push(line.join(" ").trim());line=[];}
    line.push(it.str.trim());prev=it;
    if(it.hasEOL){if(line.length)lines.push(line.join(" ").trim());line=[];prev=null;}
  }
  if(line.length)lines.push(line.join(" ").trim());
  // Maintain extracted line order; merge likely wrapped sentences conservatively.
  const paragraphs=[];let current="";
  for(const l of lines.filter(Boolean)){if(!current)current=l;else if(/[.!?]$/.test(current)||l.length<35||current.length>650){paragraphs.push(current);current=l;}else current+=(current.endsWith("-")?"":" ")+l;}
  if(current)paragraphs.push(current);
  return paragraphs.map(p=>literal(p)).join("\n\n");
}
function literal(text) { return escape(text).replace(/([\\$!*_~[\]#|])/g,"\\$1"); }
async function importFile(file,filename) {
  dep();
  if(/\.zip$/i.test(filename))return restoreProject(file,filename);
  if(!/\.pdf$/i.test(filename))throw Error("Choose a PDF or a Manuscript Desk backup ZIP.");
  if(file.size>100*1024*1024)throw Error("Please select a PDF below 100 MB.");
  const d={id:crypto.randomUUID().replaceAll("-","").slice(0,16),title:filename.replace(/\.pdf$/i,""),original:file,assets:{},revision:crypto.randomUUID(),warnings:[]};
  const p=await pdf(d);d.pages=p.numPages;
  const chunks=["# "+literal(d.title.replace(/[\r\n]/g," "))];
  let chars=0;
  for(let i=1;i<=p.numPages;i++){
    if(i===1||i%3===0)document.getElementById("status").textContent="Extracting PDF — page "+i+" of "+p.numPages;
    const page=await p.getPage(i),content=await page.getTextContent(),text=pageText(content.items);chars+=text.length;
    chunks.push("## Page "+i,text||"*No selectable text on this page.*");
    try{chunks.push(...await imagesOnPage(page,i,d.assets));}catch{ /* extraction is best effort */ }
    page.cleanup();
  }
  d.markdown=chunks.filter(Boolean).join("\n\n")+"\n";
  d.warnings=[chars?"PDF imported. Check extracted reading order, equations and figures against the original.":"No selectable text detected. This may require OCR; use Markdown to add text."];
  d.review=reviewModel(); const result=payload(d); await persist(d); return result;
}
async function exportPdf(d) {
  if(!window.html2pdf)throw Error("PDF export library unavailable. Check connection.");
  const wrap=document.createElement("div");wrap.className="draft web-export";wrap.style.cssText="width:680px;max-width:none;padding:12px;background:#fff;color:#1c2530;font:15px/1.55 Georgia,serif;box-shadow:none";
  wrap.innerHTML=blocks(d).out.map(b=>b.html).join("\n");
  wrap.querySelectorAll("img").forEach(i=>{i.style.maxWidth="100%";i.style.maxHeight="660px";i.style.objectFit="contain";});
  wrap.querySelectorAll("table").forEach(t=>t.style.fontSize="12px");
  // Export bounded groups instead of allocating a single huge canvas for a manuscript.
  if(!window.PDFLib)throw Error("PDF merge library unavailable. Check connection.");
  const merged=await PDFLib.PDFDocument.create(), holder=document.createElement("div");
  holder.style.cssText="position:absolute;left:-100000px;top:0;width:700px;pointer-events:none";
  holder.append(wrap);document.body.append(holder);
  const children=[...wrap.children], groups=[]; let group=[],height=0;
  await Promise.all([...wrap.querySelectorAll("img")].map(i=>i.decode().catch(()=>{})));
  for(const child of children){const h=Math.max(24,child.getBoundingClientRect().height+22);if(group.length&&height+h>1450){groups.push(group);group=[];height=0;}group.push(child);height+=h;}
  if(group.length)groups.push(group);
  holder.remove();
  for(let idx=0;idx<groups.length;idx++){
    document.getElementById("status").textContent="Generating PDF — section "+(idx+1)+" of "+groups.length;
    const section=wrap.cloneNode(false);section.append(...groups[idx].map(n=>n.cloneNode(true)));
    const part=await html2pdf().set({margin:[12,12,12,12],image:{type:"jpeg",quality:.95},html2canvas:{scale:1.35,useCORS:false,backgroundColor:"#fff"},jsPDF:{unit:"mm",format:"letter",orientation:"portrait"},pagebreak:{mode:["css","legacy"],avoid:["img","tr"]}}).from(section).outputPdf("arraybuffer");
    const parsed=await PDFLib.PDFDocument.load(part);for(const page of await merged.copyPages(parsed,parsed.getPageIndices()))merged.addPage(page);
  }
  if(!merged.getPageCount())merged.addPage();
  const result=new Blob([await merged.save()],{type:"application/pdf"});
  const lib=await pdfLib(), parsed=await lib.getDocument({data:new Uint8Array(await result.arrayBuffer()),isEvalSupported:false}).promise;
  d.revised=result;d.revisedPages=parsed.numPages;d.exportRevision=d.revision;await parsed.destroy();await persist(d,'export',d.revision);
  return {pages:d.revisedPages};
}
const statuses=["open","in_progress","addressed","discuss"];
function reviewModel(review={}) {
  if(!review||!Array.isArray(review.tickets||[])||review.tickets?.length>3000)throw Error("Invalid review register.");
  const ids=new Set();
  const tickets=(review.tickets||[]).map(t=>{
    if(typeof t.id!=="string" || !/^[\w.-]{1,64}$/.test(t.id)||ids.has(t.id))throw Error("Invalid or duplicate review ticket.");
    ids.add(t.id);
    const result={id:t.id,status:statuses.includes(t.status)?t.status:"open",needs_evidence:!!t.needs_evidence};
    for(const key of ["location","title","proposal","source_quote","notes","anchor","current_anchor","section_anchor","source_line","updated_at"])result[key]=String(t[key]??"");
    result.comments=(t.comments||[]).map(c=>({text:String(c.text||""),author:String(c.author||""),time:String(c.time||"")}));
    return result;
  });
  return {tickets,available:true,captured_date:String(review.captured_date||""),revision:crypto.randomUUID()};
}
async function restoreProject(file,filename){
  if(!window.JSZip)throw Error("ZIP library unavailable. Check your connection and reload.");
  if(file.size>180*1024*1024)throw Error("Project ZIP exceeds 180 MB.");
  const archive=await JSZip.loadAsync(await file.arrayBuffer());
  const entries=Object.values(archive.files).filter(f=>!f.dir);
  const total=entries.reduce((a,f)=>a+f._data.uncompressedSize,0);
  if(entries.length>600||!Number.isSafeInteger(total)||total>250*1024*1024)throw Error("Project exceeds the browser import limit.");
  const draft=archive.file("draft.md"),original=archive.file("original.pdf"),meta=archive.file("desk.json");
  if(!draft||!original||draft._data.uncompressedSize>8e6||meta?._data.uncompressedSize>8e6)throw Error("Open a Desk project containing draft.md and original.pdf.");
  const settings=meta?JSON.parse(await meta.async("string")):{};
  const d={id:crypto.randomUUID().replaceAll("-","").slice(0,16),title:String(settings.title||filename.replace(/(?:-project)?\.zip$/i,"")).slice(0,220),
    markdown:await draft.async("string"),assets:{},revision:crypto.randomUUID(),review:reviewModel(settings.review),
    showDeleted:(Array.isArray(settings.showDeleted)?settings.showDeleted:[]).filter(x=>Array.isArray(x)&&x.length>=2&&x.every(v=>typeof v==="string")).slice(0,50)};
  const blob=async(f,type)=>new Blob([await f.async("uint8array")],{type});
  for(const f of entries){
    const m=/^([\w -]+\/)*[\w .-]+\.(png|jpe?g|webp|gif)$/i.exec(f.name);
    if(m)d.assets[f.name]=await blob(f,"image/"+m[2].toLowerCase().replace("jpg","jpeg"));
  }
  d.original=await blob(original,"application/pdf");d.pages=(await pdf(d)).numPages;
  if(archive.file("revised.pdf")){
    d.revised=await blob(archive.file("revised.pdf"),"application/pdf");
    d.exportRevision=settings.exportStale===false?d.revision:"previous";
    d.revisedPages=(await pdf(d,"revised")).numPages;
  }
  const result=payload(d);await persist(d);
  result.warnings=["Project opened in this browser. "+Object.keys(d.assets).length+" images and "+d.review.tickets.length+" tickets."+(result.exportStale?" Draft has changed since the PDF was generated.":"")];
  return result;
}
function response(value,status=200){return new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});}
async function request(path,opts={}){
  const url={pathname:path};
  try {
    await ready;
    if(url.pathname==="/api/documents")return response({documents:[...docs.values()].map(d=>({id:d.id,title:d.title}))});
    if(url.pathname==="/api/import")return response(await importFile(opts.body,decodeURIComponent(new Headers(opts.headers).get("X-File-Name")||"Imported PDF")),201);
    const m=url.pathname.match(/^\/api\/documents\/([^/]+)(?:\/(.*))?$/);
    if(!m)return response({error:"Unknown action"},404);
    const original=docs.get(m[1]);if(!original)return response({error:"Document not found"},404);
    const d={...original},action=m[2]||"";
    if(!action)return response(payload(d));
    if(action==="review"){
      if(opts.method!=="POST")return response(d.review);
      const data=JSON.parse(opts.body);
      if(data.revision!==d.review.revision)return response({error:"The review changed. Reload after copying your notes."},409);
      d.review=reviewModel(d.review);
      const time=new Date().toISOString();
      if(data.add){
        if(!data.comment?.trim()||!data.quote?.trim())throw Error("Enter a passage and a comment.");
        let n=d.review.tickets.length+1;
        while(d.review.tickets.some(t=>t.id==="R-"+n))n++;
        d.review.tickets.push({id:"R-"+n,status:"open",location:"Manuscript",source_quote:data.quote,anchor:data.quote,title:data.comment.slice(0,85),comments:[{author:"Local review",text:data.comment,time:time.slice(0,10)}],notes:"",updated_at:time});
      } else {
        const t=d.review.tickets.find(t=>t.id===data.ticket_id);
        if(!t||!statuses.includes(data.status)||typeof data.notes!=="string"||data.notes.length>10000)throw Error("Invalid ticket update.");
        Object.assign(t,{status:data.status,notes:data.notes,updated_at:time});
      }
      await persist(d,"review",data.revision);
      return response(d.review);
    }
    if(action==="save"){
      const req=JSON.parse(opts.body);if(d.revision!==req.revision)return response({error:"Draft changed in another tab"},409);
      if(typeof req.markdown==="string")d.markdown=req.markdown;
      else {
        const {tokens}=blocks(d),updates=new Map(req.changes.map(v=>[v.id,v.html]));
        d.markdown=tokens.map((t,i)=>updates.has(String(i))?toMarkdown(updates.get(String(i)),d)+"\n\n":t.raw).join("");
      }
      d.revision=crypto.randomUUID();const result=payload(d);await persist(d,'draft',req.revision);return response(result);
    }
    if(action==="export"){ if(d.revision!==JSON.parse(opts.body).revision)return response({error:"Draft changed"},409);return response(await exportPdf(d)); }
    return response({error:"Unsupported action in web edition"},404);
  }catch(e){console.error(e);return response({error:e.message||String(e)},e.status||500);}
};
let observer;
window.DeskWeb={
  request,
  pdfURL(id,version){const d=docs.get(id),blob=version==="revised"?d?.revised:d?.original;return blob?blobURL(id+":"+version+":"+(version==="revised"?d.exportRevision:"original"),blob):"#";},
  setPageImage(image,id,number,version){
    const d=docs.get(id);if(!d)return;
    image.style.aspectRatio="8.5 / 11";image.style.width="100%";image.loading="eager";
    const render=async()=>{try{const p=await pdf(d,version),page=await p.getPage(number),{canvas}=await drawPage(page,1.2);const blob=await new Promise(r=>canvas.toBlob(r,"image/jpeg",.92));image.src=blobURL(id+":"+version+":"+number+":"+(version==="revised"?d.exportRevision:"original"),blob);image.style.aspectRatio="auto";canvas.width=canvas.height=1;}catch(e){image.alt="Page unavailable: "+e.message;}};
    if("IntersectionObserver" in window){
      if(!observer)observer=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);e.target._renderPage();}},{rootMargin:"600px"});
      image._renderPage=render;observer.observe(image);
    }else render();
  },
  async downloadProject(id){
    const d=docs.get(id);if(!d||!window.JSZip)throw Error("Backup library unavailable. Reload with an internet connection.");
    const zip=new JSZip();
    zip.file("desk.json",JSON.stringify({title:d.title,exportStale:d.exportRevision!==d.revision,review:d.review,showDeleted:d.showDeleted||[]}));
    zip.file("draft.md",d.markdown);zip.file("original.pdf",d.original);if(d.revised)zip.file("revised.pdf",d.revised);
    for(const [name,blob] of Object.entries(d.assets||{}))zip.file(name,blob);
    const a=document.createElement("a");a.href=URL.createObjectURL(await zip.generateAsync({type:"blob"}));a.download=d.title.replace(/[^a-z0-9_-]+/gi,"-")+"-project.zip";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
};
})();

