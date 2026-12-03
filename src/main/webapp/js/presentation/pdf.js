const attr='clfExhibitAnnotations';
const read=(graph,cell,key)=>JSON.parse(graph.getAttributeForCell(cell,key,'[]'));
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(id);
const units=10000;

function records(graph,cell){
  const list=read(graph,cell,attr),keys=new Set();
  if(!Array.isArray(list)||list.length>2000)throw Error('Invalid exhibit markup.');
  for(const r of list){
    const key=r.attachmentId+'#'+r.page;
    if(!validId(r.attachmentId)||!Number.isSafeInteger(r.page)||r.page<1||keys.has(key)||
      !Array.isArray(r.strokes)||r.strokes.length>500||r.strokes.some(s=>
        !Number.isInteger(s.w)||s.w<1||s.w>500||!Array.isArray(s.p)||s.p.length<2||
        s.p.length>4000||s.p.length%2||s.p.some(v=>!Number.isInteger(v)||v<0||v>units)))throw Error('Invalid exhibit markup.');
    keys.add(key);
  }
  return list;
}
export function removeExhibit(graph,cell,index){
  const all=read(graph,cell,'clfExhibits'),id=all[index].id;
  if(id&&all.filter(f=>f.id===id).length!==1)throw Error('Ambiguous exhibit ID.');
  const list=records(graph,cell),keep=list.filter(r=>r.attachmentId!==id);
  graph.model.beginUpdate();
  try{
    graph.setAttributeForCell(cell,'clfExhibits',JSON.stringify(all.filter((_,i)=>i!==index)));
    if(keep.length!==list.length)graph.setAttributeForCell(cell,attr,JSON.stringify(keep));
  }finally{graph.model.endUpdate();}
}

export function pdfViewer(host,ui,cell,index,file,url){
  const graph=ui.editor.graph;
  const add=(parent,tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;parent.append(e);return e;};
  const bar=add(host,'div');bar.className='clf-group pdf-tools';
  const button=(label,fn)=>{const b=add(bar,'button',label);b.onclick=fn;return b;};
  const error=add(host,'output');error.setAttribute('role','status');
  let task,doc,page=1,token=0,dead=false,pen=false,stroke=null,pointer=null,id=file.id;
  let surface,overlay,fit=1;
  const origin=add(host,'iframe');origin.title=file.name;origin.src=url;
  function strokes(){return records(graph,cell).find(r=>r.attachmentId===id&&r.page===page)?.strokes||[];}
  function change(transform){
    const all=read(graph,cell,'clfExhibits'),ids=new Set();
    for(const f of all)if(f.id){if(!validId(f.id)||ids.has(f.id))throw Error('Invalid or ambiguous exhibit ID.');ids.add(f.id);}
    const target=id?all.find(f=>f.id===id):all[index];
    if(!target||target.data!==file.data||(!id&&target.name!==file.name))throw Error('Exhibit changed. Reopen it.');
    const list=records(graph,cell),next=transform(strokes());
    if(next.length>500)throw Error('This page already has 500 strokes.');
    const migrate=all.some(f=>!f.id);for(const f of all)if(!f.id)f.id=crypto.randomUUID();
    const result=list.filter(r=>!(r.attachmentId===target.id&&r.page===page));
    if(next.length)result.push({attachmentId:target.id,page,strokes:next});
    const payload=JSON.stringify(result);
    let count=result.length,bytes=payload.length;
    const roots=(ui.pages||[]).map(page=>page===ui.currentPage?graph.model.root:ui.updatePageRoot(page).root);
    if(!roots.length)roots.push(graph.model.root);
    for(const root of roots){
      const stack=[root];
      while(stack.length){
        const c=stack.pop();
        const value=c!==cell&&c.value?.getAttribute?.(attr);
        if(value){bytes+=value.length;count+=JSON.parse(value).length;}
        for(let i=0;i<c.getChildCount();i++)stack.push(c.getChildAt(i));
      }
    }
    if(count>2000||bytes>1048576)throw Error('Diagram markup limit reached.');
    graph.model.beginUpdate();
    try{
      if(migrate)graph.setAttributeForCell(cell,'clfExhibits',JSON.stringify(all));
      graph.setAttributeForCell(cell,attr,payload);id=target.id;
    }finally{graph.model.endUpdate();}
  }
  function edit(fn){try{change(fn);error.textContent='';}catch(e){error.textContent=e.message;}paint();}
  function paint(){
    if(!overlay)return;
    const ctx=overlay.getContext('2d'),w=overlay.width,h=overlay.height;ctx.clearRect(0,0,w,h);
    for(const {p,w:width} of [...strokes(),...(stroke?[stroke]:[])]){
      ctx.lineWidth=width*w/units;ctx.strokeStyle=ctx.fillStyle='#e0201b';ctx.lineCap=ctx.lineJoin='round';
      ctx.beginPath();ctx.moveTo(p[0]*w/units,p[1]*h/units);
      if(p.length===2){ctx.arc(p[0]*w/units,p[1]*h/units,ctx.lineWidth/2,0,Math.PI*2);ctx.fill();}
      else{for(let i=2;i<p.length;i+=2)ctx.lineTo(p[i]*w/units,p[i+1]*h/units);ctx.stroke();}
    }
  }
  function point(e){
    const r=overlay.getBoundingClientRect(),unit=n=>Math.max(0,Math.min(units,Math.round(n*units)));
    return [unit((e.clientX-r.left)/r.width),unit((e.clientY-r.top)/r.height)];
  }
  function cancel(){stroke=null;pointer=null;paint();}
  async function draw(){
    const seq=++token;stroke=null;pointer=null;overlay=null;surface.replaceChildren();
    try{
      const pdfPage=await doc.getPage(page);if(dead||seq!==token)return;
      const base=pdfPage.getViewport({scale:1}),v=pdfPage.getViewport({scale:Math.min(2,1800/Math.max(base.width,base.height))});
      const wrap=add(surface,'div');wrap.className='pdf-sheet';wrap.style.width=fit*100+'%';
      const canvas=add(wrap,'canvas');canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);
      await pdfPage.render({canvasContext:canvas.getContext('2d'),viewport:v}).promise;
      if(dead||seq!==token)return;
      overlay=add(wrap,'canvas');overlay.className='pdf-ink';overlay.width=canvas.width;overlay.height=canvas.height;
      overlay.style.touchAction=pen?'none':'auto';paint();
      overlay.onpointerdown=e=>{if(!pen||e.button!==0||stroke)return;pointer=e.pointerId;overlay.setPointerCapture(pointer);stroke={w:30,p:point(e)};paint();};
      overlay.onpointermove=e=>{if(!stroke||pointer!==e.pointerId)return;const p=point(e);if(stroke.p.length<4000&&Math.hypot(p[0]-stroke.p.at(-2),p[1]-stroke.p.at(-1))>=8){stroke.p.push(...p);paint();}};
      overlay.onpointerup=e=>{if(!stroke||pointer!==e.pointerId)return;const done=stroke;if(done.p.length<4000)done.p.push(...point(e));stroke=null;pointer=null;edit(old=>[...old,done]);};
      overlay.onpointercancel=overlay.onlostpointercapture=()=>{if(stroke)cancel();};
    }catch(e){if(!dead&&seq===token)error.textContent=e.message;}
  }
  async function open(){
    launch.disabled=true;
    try{
      const lib=await import('./pdf.min.mjs');if(dead)return;
      lib.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.min.mjs',import.meta.url).href;
      task=lib.getDocument({url,isEvalSupported:false});doc=await task.promise;if(dead)return;
      records(graph,cell);origin.remove();bar.replaceChildren();surface=add(host,'div');surface.className='pdf-pages';
      const toggle=button('Pen',()=>{cancel();pen=!pen;toggle.setAttribute('aria-pressed',String(pen));if(overlay)overlay.style.touchAction=pen?'none':'auto';});
      toggle.setAttribute('aria-pressed','false');
      button('Undo stroke',()=>{if(strokes().length)edit(old=>old.slice(0,-1));});
      button('Clear page',()=>{if(strokes().length)edit(()=>[]);}).className='clf-danger';
      const prev=button('Previous page',()=>go(page-1)),counter=add(bar,'span'),next=button('Next page',()=>go(page+1));
      function go(n){page=n;counter.textContent=page+' / '+doc.numPages;prev.disabled=page===1;next.disabled=page===doc.numPages;draw();}
      function zoom(f){fit=Math.max(.5,Math.min(4,fit*f));if(surface.firstChild)surface.firstChild.style.width=fit*100+'%';}
      button('Zoom page out',()=>zoom(1/1.25));button('Zoom page in',()=>zoom(1.25));go(1);
    }catch(e){if(!dead){error.textContent=e.message;launch.disabled=false;}}
  }
  function modelChanged(){
    const all=read(graph,cell,'clfExhibits');
    if(id&&!all.some(f=>f.id===id)&&all[index]?.data===file.data&&!all[index].id)id=undefined;
    paint();
  }
  graph.model.addListener(mxEvent.CHANGE,modelChanged);
  const launch=button('Mark up PDF',open);
  try{if(id&&records(graph,cell).some(r=>r.attachmentId===id))open();}catch(e){error.textContent=e.message;}
  return ()=>{graph.model.removeListener(modelChanged);dead=true;token++;task?.destroy().catch(()=>{});};
}
