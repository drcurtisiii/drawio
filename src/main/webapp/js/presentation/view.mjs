import {pdfViewer,removeExhibit} from './pdf.js';
import {badge,canPreview,thumbnail} from './markers.mjs';
import {planRoutes} from './routes.mjs';

let proportion=50;
function el(tag,parent,label){const n=document.createElement(tag);if(label)n.textContent=label;parent?.append(n);return n;}
function button(parent,label,fn){const b=el('button',parent,label);b.onclick=fn;return b;}
function files(graph,cell){return JSON.parse(graph.getAttributeForCell(cell,'clfExhibits','[]'));}
function name(graph,c){const doc=new DOMParser().parseFromString(graph.getLabel(c),'text/html');return doc.body.textContent.trim()||c.id;}
function urlOf(file){
  if(!/^data:[\w.+/-]*;base64,[a-z\d+/=\s]*$/i.test(file.data))throw Error('Invalid embedded exhibit.');
  const bytes=Uint8Array.from(atob(file.data.split(',')[1]),ch=>ch.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes],{type:file.type}));
}
export function exhibits(ui){
  const g=ui.editor.graph,c=g.getSelectionCell();
  if(!c||!g.model.isVertex(c))return ui.alert('Select a diagram node first.');
  const d=el('dialog',document.body);d.className='clf-ui clf-dialog';
  const x=button(d,'×',()=>d.close());x.className='clf-close';x.ariaLabel='Close exhibits';
  el('div',d,'Node exhibits').className='clf-eyebrow';
  el('h2',d,name(g,c));
  el('p',d,'Files attached here stay with this node and save with the diagram.');
  const list=el('div',d),drop=el('label',d,'Add files'),input=el('input',drop);drop.className='clf-drop';input.type='file';input.multiple=true;
  const message=el('p',d);message.className='clf-error';message.setAttribute('role','alert');
  function save(data){g.setAttributeForCell(c,'clfExhibits',JSON.stringify(data));draw();}
  function draw(){list.replaceChildren();const all=files(g,c);
    if(!all.length)el('p',list,'No exhibits attached yet.').className='clf-muted';
    all.forEach((f,i)=>{const row=el('div',list);row.className='clf-list-row';el('span',row,f.name).title=f.name;
      const actions=el('span',row);
      if(canPreview(f)||f.preview)button(actions,f.preview?'Use paperclip':'Use as thumbnail',()=>save(all.map((v,j)=>({...v,preview:!f.preview&&i===j})))).className='clf-small';
      actions.append(' ');button(actions,'Remove',()=>{try{removeExhibit(g,c,i);draw();}catch(e){message.textContent=e.message;}}).className='clf-small clf-danger';});}
  async function add(picked){input.disabled=true;message.textContent='';try{
    const added=await Promise.all([...picked].map(async f=>({id:crypto.randomUUID(),name:f.name,type:f.type||'application/octet-stream',data:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(f);})})));
    save([...files(g,c),...added]);input.value='';
  }catch(err){message.textContent=err.message;}finally{input.disabled=false;}}
  input.onchange=()=>add(input.files);
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('clf-over');};
  drop.ondragleave=()=>drop.classList.remove('clf-over');
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('clf-over');if(e.dataTransfer?.files.length)add(e.dataTransfer.files);};
  const foot=el('div',d);foot.className='clf-actions';button(foot,'Done',()=>d.close()).className='clf-primary';
  d.onclose=()=>d.remove();draw();d.showModal();
}
// Label text with its line breaks kept, for the 3D faces.
function lines(graph,c){
  const doc=new DOMParser().parseFromString(graph.getLabel(c),'text/html');
  doc.body.querySelectorAll('br').forEach(b=>b.replaceWith('\n'));
  doc.body.querySelectorAll('div,p,li').forEach(b=>b.prepend('\n'));
  return doc.body.textContent.replace(/[ \t]+\n/g,'\n').replace(/\n{2,}/g,'\n').trim()||c.id;
}
// An attachment marker sits inside its node at the right edge: a thumbnail of the first page or picture when the node
// has one, otherwise a small paperclip in the corner. The label wraps in the space left of it.
// Every thumbnail is the same size: a letter-shaped page (8.5 x 11). A picture is fitted whole inside that same frame.
const PAD=6,THUMB_H=90,THUMB_W=Math.round(THUMB_H*8.5/11),NEEDED_H=THUMB_H+2*PAD;
function slot(w,h,img){
  if(img){
    const k=Math.min(1,w*.4/THUMB_W,(h-2*PAD)/THUMB_H),bw=THUMB_W*k,bh=THUMB_H*k;
    return {w:bw,h:bh,x:w/2-PAD-bw/2,y:0,reserve:bw+PAD};
  }
  const s=Math.max(10,Math.min(22,h-2*PAD,w*.25));
  return {w:s,h:s,x:w/2-PAD-s/2,y:h/2-PAD-s/2,reserve:s+PAD};
}
function markerCanvas(img,box){
  if(!img)return badge();
  const k=Math.min(4,1200/Math.max(box.w,box.h)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(box.w*k));canvas.height=Math.max(1,Math.round(box.h*k));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  const fit=Math.min(canvas.width/img.width,canvas.height/img.height),iw=img.width*fit,ih=img.height*fit;
  ctx.drawImage(img,(canvas.width-iw)/2,(canvas.height-ih)/2,iw,ih);
  ctx.strokeStyle='#7d8b96';ctx.lineWidth=Math.max(1,k*.75);ctx.strokeRect(0,0,canvas.width,canvas.height);
  return canvas;
}
// A node with a thumbnail that is too short for the standard size grows taller, in the diagram itself (one undoable
// step). Everything below it in its column moves down by the same amount, waypoints included, and any box that
// holds it grows with it, so nothing ends up overlapping.
function makeRoom(graph){
  if(!graph.isEnabled())return; // a view-only link never changes the diagram
  const model=graph.model,short=[];
  graph.view.states.visit((id,s)=>{
    const c=s.cell,geo=model.getGeometry(c);
    if(model.isVertex(c)&&geo&&!geo.relative&&geo.height<NEEDED_H&&files(graph,c).some(f=>f.preview&&canPreview(f)))short.push(c);
  });
  if(!short.length)return;
  short.sort((a,b)=>model.getGeometry(a).y-model.getGeometry(b).y);
  model.beginUpdate();
  try{
    for(const cell of short){
      const geo=model.getGeometry(cell),dy=NEEDED_H-geo.height,bottom=geo.y+geo.height,left=geo.x,right=geo.x+geo.width;
      const overlaps=(x,w)=>x<right&&x+w>left,parent=model.getParent(cell);
      for(const other of model.getChildren(parent)||[]){
        if(other===cell)continue;
        const g=model.getGeometry(other);if(!g)continue;
        if(model.isVertex(other)&&!g.relative&&g.y>=bottom-1&&overlaps(g.x,g.width)){
          const moved=g.clone();moved.y+=dy;model.setGeometry(other,moved);
        }else if(model.isEdge(other)&&g.points?.some(p=>p.y>=bottom-1&&p.x>=left&&p.x<=right)){
          const moved=g.clone();moved.points=g.points.map(p=>p.y>=bottom-1&&p.x>=left&&p.x<=right?new mxPoint(p.x,p.y+dy):p);model.setGeometry(other,moved);
        }
      }
      const grown=geo.clone();grown.height=NEEDED_H;model.setGeometry(cell,grown);
      for(let box=parent;box&&model.isVertex(box);box=model.getParent(box)){
        const g=model.getGeometry(box);if(!g)break;
        const taller=g.clone();taller.height+=dy;model.setGeometry(box,taller);
      }
    }
  }finally{model.endUpdate();}
}
// Runs draw() while the view gives each marked node extra right-hand label spacing, then puts the view back.
function withRoom(graph,marked,draw){
  if(!marked.size)return draw();
  const view=graph.view,own=Object.prototype.hasOwnProperty.call(graph,'getCellStyle'),original=graph.getCellStyle;
  const refresh=()=>{for(const cell of marked.keys()){view.invalidate(cell,true,true);const s=view.getState(cell);if(s)s.invalidStyle=true;}view.validate();};
  graph.getCellStyle=function(cell,...rest){
    const style=original.call(this,cell,...rest),info=marked.get(cell);
    return info?{...style,spacingRight:(Number(style.spacingRight)||0)+info.box.reserve}:style;
  };
  try{refresh();return draw();}
  finally{if(own)graph.getCellStyle=original;else delete graph.getCellStyle;refresh();}
}
// The page color chosen in draw.io (Format panel > Background), resolved to plain rgb() so 2D and 3D can both use it.
// "None" falls back to draw.io's own page color, which follows light/dark mode.
function pageColor(graph){
  const bg=graph.background,raw=bg&&bg!=='none'&&bg!=='transparent'?bg:graph.defaultPageBackgroundColor;
  const probe=document.createElement('span');probe.style.color='rgb(255, 255, 255)';probe.style.color=raw||'';
  document.body.append(probe);const c=getComputedStyle(probe).color;probe.remove();
  const m=c.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  return m&&(m[4]===undefined||Number(m[4])>0)?`rgb(${m[1]}, ${m[2]}, ${m[3]})`:'rgb(255, 255, 255)';
}

export async function present(ui,switchPage){
  makeRoom(ui.editor.graph);
  const graph=ui.editor.graph,bounds=graph.getGraphBounds(),scale=graph.view.scale;
  // Load every thumbnail first, so each node knows how much room its marker takes before the diagram is drawn.
  const marked=new Map(),vertices=[];
  graph.view.states.visit((id,s)=>{if(graph.model.isVertex(s.cell))vertices.push(s);});
  await Promise.all(vertices.map(async s=>{
    const all=files(graph,s.cell);if(!all.length)return;
    const preview=all.find(f=>f.preview&&canPreview(f));
    const img=preview?await thumbnail(preview).catch(()=>null):null;
    marked.set(s.cell,{count:all.length,img,box:slot(s.width/scale,s.height/scale,img)});
  }));
  // Draw the diagram with the label of each marked node kept clear of its marker. The diagram itself is not changed:
  // only the styles the view uses for this one drawing.
  const page=pageColor(graph);
  // No background rect in the SVG: draw.io writes it as light-dark(color, inverted), which shows the inverted (pale)
  // side when the editor is in dark mode. The stage behind the SVG carries the page color instead.
  const svg=withRoom(graph,marked,()=>graph.getSvg(null,1,0,false,false,true));
  const W=parseFloat(svg.getAttribute('width'))||1,H=parseFloat(svg.getAttribute('height'))||1;
  const nodes=[],edges=[];
  const coord=p=>({x:(p.x-bounds.x)/scale,y:(p.y-bounds.y)/scale});
  graph.view.states.visit((id,s)=>{
    if(graph.model.isVertex(s.cell))nodes.push({id:s.cell.id,cell:s.cell,...coord(s),w:s.width/scale,h:s.height/scale,
      label:lines(graph,s.cell),style:s.style});
    if(graph.model.isEdge(s.cell))edges.push({source:s.visibleSourceState?.cell.id??s.cell.source?.id,
      target:s.visibleTargetState?.cell.id??s.cell.target?.id,points:(s.absolutePoints||[]).filter(Boolean).map(coord),
      label:s.cell.value?name(graph,s.cell):'',labelPoint:s.absoluteOffset&&coord(s.absoluteOffset),style:s.style});
  });
  const routes=planRoutes(nodes,edges);
  const d=el('dialog',document.body);d.className='clf-present clf-ui';
  const toolbar=el('header',d),body=el('main',d),stage=el('div',body);stage.className='stage';stage.tabIndex=0;stage.style.background=page;
  const flat=el('div',stage),space=el('div',stage);flat.className='projection';space.className='projection';space.hidden=true;
  const flatSvg=document.importNode(svg,true);flat.append(flatSvg);
  let selected=nodes.find(n=>n.cell===graph.getSelectionCell()),index=0,split=false,three=false,modal=false,camera,loading,flatZoom=1,dx=0,dy=0,activeUrl,shown='',returnFocus;
  function placeMarker(n,info){
    if(!info){n.mark?.remove();n.mark=n.badge=n.box=null;camera?.refreshBadge(n);return;}
    n.box=info.box;n.badge=markerCanvas(info.img,n.box);
    const mark=n.mark||=document.createElementNS('http://www.w3.org/2000/svg','image');
    mark.setAttribute('aria-label',info.count+' attached exhibit'+(info.count===1?'':'s'));
    mark.setAttribute('x',n.x+n.w/2+n.box.x-n.box.w/2);mark.setAttribute('y',n.y+n.h/2-n.box.y-n.box.h/2);
    mark.setAttribute('width',n.box.w);mark.setAttribute('height',n.box.h);
    if(Number(n.style.rotation))mark.setAttribute('transform','rotate('+Number(n.style.rotation)+' '+(n.x+n.w/2)+' '+(n.y+n.h/2)+')');
    mark.setAttribute('href',n.badge.toDataURL());flatSvg.append(mark);
    camera?.refreshBadge(n);
  }
  // After an exhibit change during the presentation. The marker updates now; the label makes room for a new or
  // larger marker the next time the presentation opens.
  async function updateMarker(n){
    const all=files(graph,n.cell),preview=all.find(f=>f.preview&&canPreview(f));
    const img=preview?await thumbnail(preview).catch(()=>null):null;
    if(d.open)placeMarker(n,all.length?{count:all.length,img,box:slot(n.w,n.h,img)}:null);
  }
  for(const n of nodes)if(marked.has(n.cell))placeMarker(n,marked.get(n.cell));
  const divider=el('div',body);divider.className='grip';divider.tabIndex=0;divider.setAttribute('role','separator');divider.setAttribute('aria-label','Resize diagram and exhibit');divider.setAttribute('aria-orientation','vertical');
  for(const [key,val] of [['min',15],['max',85]])divider.setAttribute('aria-value'+key,val);
  const panel=el('section',body),heading=el('strong',panel),fileList=el('select',panel),media=el('div',panel);panel.className='exhibit';media.className='media';fileList.ariaLabel='Exhibit';
  const viewer=el('dialog',d);viewer.className='exhibit-dialog';viewer.ariaLabel='Node exhibits';
  viewer.oncancel=e=>{e.preventDefault();close.click();};
  const close=button(panel,'Close exhibit',()=>{modal=false;layout();returnFocus?.focus();});
  const tab=el('select',toolbar);tab.ariaLabel='Diagram tab';
  for(const page of ui.pages||[])tab.add(new Option(page.getName(),page.getId()));
  tab.value=ui.currentPage?.getId()||'';
  tab.onchange=()=>switchPage(tab.value,renderer.value,arrangement.value);
  const selector=el('select',toolbar);selector.ariaLabel='Diagram node';
  selector.add(new Option('Select a node',''));for(const n of nodes)selector.add(new Option(name(graph,n.cell),n.id));
  selector.onchange=()=>choose(nodes.find(n=>n.id===selector.value));
  // The selects hold the mode for agent commands and the acceptance test; people use the four buttons beside them.
  const renderer=el('select',toolbar);renderer.ariaLabel='Diagram renderer';['2D','3D'].forEach(v=>renderer.add(new Option(v,v)));
  const arrangement=el('select',toolbar);arrangement.ariaLabel='Exhibit layout';['Regular','Split'].forEach(v=>arrangement.add(new Option(v,v)));
  for(const s of [renderer,arrangement]){s.className='clf-offscreen';s.tabIndex=-1;}
  const modes=el('span',toolbar);modes.className='clf-group';modes.setAttribute('role','group');modes.ariaLabel='Presentation mode';
  const modeButtons=[['2D','2D','Regular','Flat diagram'],['2D (S)','2D','Split','2D split: diagram left, exhibit right'],
    ['3D (R)','3D','Regular','3D diagram'],['3D (S)','3D','Split','3D split: diagram left, exhibit right']].map(([label,r,a,tip])=>{
    const b=button(modes,label,async()=>{
      if(renderer.value!==r){renderer.value=r;await renderer.onchange();}
      if(renderer.value===r&&arrangement.value!==a){arrangement.value=a;arrangement.onchange();}
    });b.title=tip;return [b,r,a];});
  function syncModes(){for(const [b,r,a] of modeButtons)b.setAttribute('aria-pressed',String(renderer.value===r&&arrangement.value===a));}
  const travel=el('span',toolbar);travel.className='clf-group';travel.setAttribute('role','group');travel.ariaLabel='Navigate diagram nodes';
  const first=button(travel,'<<',()=>navigate('first')),previous=button(travel,'←',()=>navigate('previous'));
  const location=el('span',travel);location.className='clf-location';location.setAttribute('aria-live','polite');
  const next=button(travel,'→',()=>navigate('next')),last=button(travel,'>>',()=>navigate('last'));
  first.ariaLabel=first.title='First node';last.ariaLabel=last.title='Last node';
  previous.ariaLabel='Previous node';next.ariaLabel='Next node';
  previous.title='Previous node (Left Arrow)';next.title='Next node (Right Arrow)';
  const fork=button(toolbar,'Next fork',()=>navigate('next-fork'));fork.title='Jump to the start of the next branch';
  function routeIndex(){return routes.findIndex(r=>r.nodes.includes(selected));}
  function navigate(direction){
    const i=routeIndex(),route=routes[i],index=route?.nodes.indexOf(selected)??-1;
    let n;
    if(direction==='first')n=routes[0]?.nodes[0];
    else if(direction==='last')n=routes.at(-1)?.nodes.at(-1);
    else if(direction==='next-fork')n=routes[i+1]?.nodes[0];
    else if(direction==='previous')n=index>0?route.nodes[index-1]:routes[i-1]?.nodes.at(-1);
    else if(direction==='next')n=route?.nodes[index+1]||routes[i+1]?.nodes[0];
    else throw Error('Unknown navigation direction');
    if(n)choose(n);return state();
  }
  const notice=el('output',toolbar);
  el('span',toolbar).className='clf-spacer';
  const open=button(toolbar,'Open exhibit',()=>{returnFocus=open;modal=true;layout();fileList.focus();});
  function fit(){if(three)camera?.fit();else{flatZoom=1;dx=dy=0;resize();}}
  function zoom(f){if(three)camera?.zoom(1/f);else{flatZoom=Math.max(.05,Math.min(100,flatZoom*f));resize();}}
  const zooms=el('span',toolbar);zooms.className='clf-group';zooms.setAttribute('role','group');zooms.ariaLabel='Zoom';
  const zoomOut=button(zooms,'−',()=>zoom(1/1.2));zoomOut.ariaLabel=zoomOut.title='Zoom out';
  button(zooms,'Fit',fit).title='Fit the diagram and reset its position (Home)';
  const zoomIn=button(zooms,'＋',()=>zoom(1.2));zoomIn.ariaLabel=zoomIn.title='Zoom in';
  button(toolbar,'Exit presentation',()=>d.close()).className='clf-quiet';
  function current(){return selected?files(graph,selected.cell):[];}
  let closePdf;
  function clear(){closePdf?.();closePdf=null;media.querySelectorAll('video,audio').forEach(v=>v.pause());media.replaceChildren();if(activeUrl)URL.revokeObjectURL(activeUrl);activeUrl=null;shown='';}
  function display(){
    const all=current(),file=all[index];
    heading.textContent=selected?name(graph,selected.cell):'Select a node';
    fileList.replaceChildren(...all.map((f,i)=>new Option(f.name,String(i))));
    fileList.value=String(index);fileList.hidden=!all.length;
    if(panel.hidden){clear();return;}
    const key=JSON.stringify([selected?.id,index]);if(shown===key)return;
    clear();shown=key;
    if(!file){media.textContent=selected?'No exhibits attached.':'Select a diagram node to see its exhibits.';return;}
    activeUrl=urlOf(file);
    let v;
    if(file.type==='application/pdf'){closePdf=pdfViewer(media,ui,selected.cell,index,file,activeUrl);return;}
    else if(file.type.startsWith('image/')){v=el('img',media);v.alt=file.name;}
    else if(/^(video|audio)\//.test(file.type)){v=el(file.type.split('/')[0],media);v.controls=true;}
    else{v=el('a',media,'Download '+file.name);v.href=activeUrl;v.download=file.name;return;}
    v.src=activeUrl;
  }
  fileList.onchange=()=>{index=Number(fileList.value);display();};
  function choose(n){if(selected!==n){selected=n;index=Math.max(0,current().findIndex(f=>f.preview));}selector.value=n?.id||'';display();
    const i=routeIndex(),r=routes[i],j=r?.nodes.indexOf(n)??-1;
    location.textContent=r?'Tree '+r.tree+' · Branch '+r.branch+' · '+(j+1)+'/'+r.nodes.length:'';
    previous.disabled=i<0||(i===0&&j===0);next.disabled=!routes.length||(i===routes.length-1&&j===r.nodes.length-1);
    first.disabled=!routes.length||(i===0&&j===0);last.disabled=next.disabled;
    fork.disabled=i+1>=routes.length;
    camera?.focus(n,!camera.status().orbitNode);
    }
  function resize(){const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;
    const s=Math.min(w/W,h/H)*.94*flatZoom;
    flatSvg.style.cssText='position:absolute;left:50%;top:50%;transform:translate(calc(-50% + '+dx+'px),calc(-50% + '+dy+'px)) scale('+s+');';
    camera?.resize();}
  function ratio(p){proportion=Math.min(85,Math.max(15,p));body.style.setProperty('--ratio',proportion+'%');divider.setAttribute('aria-valuenow',String(Math.round(proportion)));}
  function layout(){
    if(modal&&!split){if(panel.parentNode!==viewer)viewer.append(panel);if(!viewer.open)viewer.showModal();}
    else{if(viewer.open)viewer.close();if(panel.parentNode!==body)body.append(panel);}
    body.classList.toggle('split',split);divider.hidden=!split;panel.hidden=!split&&!modal;close.hidden=split;open.hidden=split;display();resize();}
  arrangement.onchange=()=>{split=arrangement.value==='Split';modal=false;layout();syncModes();};
  renderer.onchange=async()=>{three=renderer.value==='3D';space.hidden=!three;flat.hidden=three;resize();syncModes();
    if(three&&!camera&&!loading){loading=true;try{const {makeCamera}=await import('./camera.mjs');const c=await makeCamera(space,W,H,nodes,edges,page);if(!d.open)c.dispose();else {camera=c;camera.focus(selected,true);}}
      catch(e){notice.textContent='3D unavailable: '+e.message;renderer.value='2D';three=false;space.hidden=true;flat.hidden=false;syncModes();}finally{loading=false;}}};
  let drag;
  divider.onpointerdown=e=>{e.preventDefault();divider.focus();body.classList.add("resizing");divider.setPointerCapture(e.pointerId);drag=e.pointerId;};
  divider.onpointermove=e=>{if(e.pointerId===drag){const r=body.getBoundingClientRect();ratio(100*(e.clientX-r.left)/r.width);}};
  divider.onlostpointercapture=divider.onpointercancel=divider.onpointerup=()=>{drag=null;body.classList.remove("resizing");};
  divider.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();ratio(proportion+(e.key==='ArrowRight'?1:-1));}};
  let start;
  stage.addEventListener('pointerdown',e=>{if(e.button===0){start=[e.clientX,e.clientY,dx,dy];if(!three)stage.setPointerCapture(e.pointerId);}});
  stage.onpointermove=e=>{if(start&&!three){dx=start[2]+e.clientX-start[0];dy=start[3]+e.clientY-start[1];resize();}};
  stage.onpointercancel=()=>{start=null;};
  let lastHit;
  stage.onpointerup=e=>{if(!start)return;const moved=Math.hypot(e.clientX-start[0],e.clientY-start[1]);start=null;if(moved>4)return;
    if(lastHit&&e.timeStamp-lastHit.time<550&&Math.hypot(e.clientX-lastHit.x,e.clientY-lastHit.y)<5&&lastHit.node===selected){
      lastHit=null;
      if(!split&&current().length){returnFocus=stage;modal=true;layout();fileList.focus();}
      return;
    }
    function hit(n){if(n){choose(n);lastHit={time:e.timeStamp,x:e.clientX,y:e.clientY,node:n};}else lastHit=null;}
    if(three){hit(camera?.pick(e.clientX,e.clientY));return;}
    const r=flatSvg.getBoundingClientRect(),p=[(e.clientX-r.left)*W/r.width,(e.clientY-r.top)*H/r.height];
    if(!p)return;const n=nodes.filter(n=>p[0]>=n.x&&p[0]<=n.x+n.w&&p[1]>=n.y&&p[1]<=n.y+n.h).sort((a,b)=>a.w*a.h-b.w*b.h)[0];hit(n);};
  stage.addEventListener('wheel',e=>{if(!three){e.preventDefault();if(e.shiftKey){dx-=e.deltaY;resize();}else zoom(e.deltaY<0?1.1:1/1.1);}},{passive:false});
  stage.onkeydown=e=>{if(three&&['ArrowLeft','ArrowRight'].includes(e.key))navigate(e.key==='ArrowLeft'?'previous':'next');else if(e.key==='Home')fit();else if(['+','=','-'].includes(e.key))zoom(e.key==='-'?1/1.2:1.2);else if(!three&&e.key.startsWith('Arrow')){dx+=({ArrowLeft:32,ArrowRight:-32}[e.key]||0);dy+=({ArrowUp:32,ArrowDown:-32}[e.key]||0);resize();}else return;e.preventDefault();};
  d.oncancel=e=>{if(modal){e.preventDefault();close.click();}};
  const observer=new ResizeObserver(resize);observer.observe(stage);
  d.onclose=()=>{clear();observer.disconnect();camera?.dispose();d.remove();};
  d.showModal();syncModes();ratio(proportion);index=Math.max(0,current().findIndex(f=>f.preview));choose(selected);layout();stage.focus();
  function state(){
    const exhibit=current()[index];
    return {active:d.open,renderer:renderer.value,layout:arrangement.value,nodeId:selected?.id,pageId:ui.currentPage?.getId(),tree:routes[routeIndex()]?.tree,branch:routes[routeIndex()]?.branch,...(three?camera?.status():{}),
      exhibit:exhibit?.name,viewer:panel.hidden?null:(media.querySelector('iframe, .pdf-pages canvas')||media.firstElementChild)?.tagName.toLowerCase()};
  }
  return {
    refreshMarker(id){const node=nodes.find(n=>n.id===id);return node?updateMarker(node):Promise.resolve();},
    get active(){return d.open;},state,navigate,close:()=>d.close(),
    async setMode(render,layoutName){
      if(!['2D','3D'].includes(render)||!['Regular','Split'].includes(layoutName))throw Error('Invalid presentation mode');
      if(renderer.value!==render){renderer.value=render;await renderer.onchange();}
      if(renderer.value!==render)throw Error(notice.textContent);
      if(arrangement.value!==layoutName){arrangement.value=layoutName;arrangement.onchange();}
      return state();
    },
    find(query){
      return nodes.filter(n=>(name(graph,n.cell)+' '+n.id).toLowerCase().includes(query.toLowerCase()))
        .map(n=>({id:n.id,label:name(graph,n.cell),exhibits:files(graph,n.cell).map(f=>f.name)}));
    },
    select(id,filename){
      const n=nodes.find(n=>n.id===id);
      if(!n)throw Error('Unknown node on the presented page');
      const exhibits=files(graph,n.cell);
      const i=filename===undefined?-1:exhibits.findIndex(f=>f.name===filename);
      if(filename!==undefined&&i<0)throw Error('Exhibit not found on this node');
      choose(n);
      if(i>=0)index=i;
      if(!split&&exhibits.length){modal=true;returnFocus=open;}
      layout();return state();
    }
  };
}
