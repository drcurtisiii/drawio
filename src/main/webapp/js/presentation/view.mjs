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
  const d=el('dialog',document.body);el('h2',d,'Exhibits · '+name(g,c));
  const list=el('div',d), input=el('input',d);input.type='file';input.multiple=true;
  const message=el('p',d);
  function save(data){g.setAttributeForCell(c,'clfExhibits',JSON.stringify(data));draw();}
  function draw(){list.replaceChildren();const all=files(g,c);
    all.forEach((f,i)=>{const row=el('p',list,f.name+' ');
      if(canPreview(f)||f.preview)button(row,f.preview?'Use paperclip':'Use as thumbnail',()=>save(all.map((v,j)=>({...v,preview:!f.preview&&i===j}))));
      button(row,'Remove',()=>save(all.filter((_,j)=>i!==j)));});}
  input.onchange=async()=>{input.disabled=true;try{
    const added=await Promise.all([...input.files].map(async f=>({name:f.name,type:f.type||'application/octet-stream',data:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(f);})})));
    save([...files(g,c),...added]);input.value='';
  }catch(err){message.textContent=err.message;}finally{input.disabled=false;}};
  button(d,'Done',()=>d.close());d.onclose=()=>d.remove();draw();d.showModal();
}
export function present(ui,switchPage){
  const graph=ui.editor.graph,bounds=graph.getGraphBounds(),scale=graph.view.scale;
  const svg=graph.getSvg('#ffffff',1,0,false,false,true);
  const W=parseFloat(svg.getAttribute('width'))||1,H=parseFloat(svg.getAttribute('height'))||1;
  const nodes=[],edges=[];
  const coord=p=>({x:(p.x-bounds.x)/scale,y:(p.y-bounds.y)/scale});
  graph.view.states.visit((id,s)=>{
    if(graph.model.isVertex(s.cell))nodes.push({id:s.cell.id,cell:s.cell,...coord(s),w:s.width/scale,h:s.height/scale,
      label:name(graph,s.cell),style:s.style});
    if(graph.model.isEdge(s.cell))edges.push({source:s.visibleSourceState?.cell.id??s.cell.source?.id,
      target:s.visibleTargetState?.cell.id??s.cell.target?.id,points:(s.absolutePoints||[]).filter(Boolean).map(coord),
      label:s.cell.value?name(graph,s.cell):'',labelPoint:s.absoluteOffset&&coord(s.absoluteOffset),style:s.style});
  });
  const routes=planRoutes(nodes,edges);
  const d=el('dialog',document.body);d.className='clf-present';
  const toolbar=el('header',d),body=el('main',d),stage=el('div',body);stage.className='stage';stage.tabIndex=0;
  const flat=el('div',stage),space=el('div',stage);flat.className='projection';space.className='projection';space.hidden=true;
  const flatSvg=document.importNode(svg,true);flat.append(flatSvg);
  let selected=nodes.find(n=>n.cell===graph.getSelectionCell()),index=0,split=false,three=false,modal=false,camera,loading,flatZoom=1,dx=0,dy=0,activeUrl,shown='',returnFocus;
  function updateMarker(n){
    const all=files(graph,n.cell);if(!all.length)return;
    const preview=all.find(f=>f.preview&&canPreview(f));
    const size=Math.max(12,Math.min(preview?40:20,n.w/3,n.h/2));
    n.badgeSize=size;n.badge=badge();
    const mark=n.mark||=document.createElementNS('http://www.w3.org/2000/svg','image');
    mark.setAttribute('aria-label',all.length+' attached exhibit'+(all.length===1?'':'s'));
    mark.setAttribute('x',n.x+n.w-size);mark.setAttribute('y',n.y-size);
    mark.setAttribute('width',size);mark.setAttribute('height',size);
    if(Number(n.style.rotation))mark.setAttribute('transform','rotate('+Number(n.style.rotation)+' '+(n.x+n.w/2)+' '+(n.y+n.h/2)+')');
    mark.setAttribute('href',n.badge.toDataURL());flatSvg.append(mark);
    camera?.refreshBadge(n);
    const canvas=n.badge;
    if(preview)thumbnail(preview).then(img=>{
      if(!d.open||canvas!==n.badge)return;
      const ctx=n.badge.getContext('2d'),k=92/Math.max(img.width,img.height);
      ctx.fillStyle='white';ctx.fillRect(0,0,96,96);
      ctx.drawImage(img,(96-img.width*k)/2,(96-img.height*k)/2,img.width*k,img.height*k);
      mark.setAttribute('href',n.badge.toDataURL());camera?.refreshBadge(n);
    }).catch(()=>{ /* Keep the paperclip for unreadable media. */ });
  }
  nodes.forEach(updateMarker);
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
  const renderer=el('select',toolbar);renderer.ariaLabel='Diagram renderer';['2D','3D'].forEach(v=>renderer.add(new Option(v,v)));
  const arrangement=el('select',toolbar);arrangement.ariaLabel='Exhibit layout';['Regular','Split'].forEach(v=>arrangement.add(new Option(v,v)));
  const previous=button(toolbar,'←',()=>navigate('previous')),next=button(toolbar,'→',()=>navigate('next'));
  previous.ariaLabel='Previous node';next.ariaLabel='Next node';
  previous.title='Previous node (Left Arrow)';next.title='Next node (Right Arrow)';
  const fork=button(toolbar,'Next fork',()=>navigate('next-fork'));
  const location=el('span',toolbar);
  function routeIndex(){return routes.findIndex(r=>r.nodes.includes(selected));}
  function navigate(direction){
    const i=routeIndex(),route=routes[i],index=route?.nodes.indexOf(selected)??-1;
    let n;
    if(direction==='next-fork')n=routes[i+1]?.nodes[0];
    else if(direction==='previous')n=index>0?route.nodes[index-1]:routes[i-1]?.nodes.at(-1);
    else if(direction==='next')n=route?.nodes[index+1]||routes[i+1]?.nodes[0];
    else throw Error('Unknown navigation direction');
    if(n)choose(n);return state();
  }
  const open=button(toolbar,'Open exhibit',()=>{returnFocus=open;modal=true;layout();fileList.focus();});
  function fit(){if(three)camera?.fit();else{flatZoom=1;dx=dy=0;resize();}}
  function zoom(f){if(three)camera?.zoom(1/f);else{flatZoom=Math.max(.05,Math.min(100,flatZoom*f));resize();}}
  button(toolbar,'Zoom in',()=>zoom(1.2));button(toolbar,'Zoom out',()=>zoom(1/1.2));button(toolbar,'Fit',fit);button(toolbar,'Exit presentation',()=>d.close());
  const notice=el('output',toolbar);
  function current(){return selected?files(graph,selected.cell):[];}
  function clear(){media.querySelectorAll('video,audio').forEach(v=>v.pause());media.replaceChildren();if(activeUrl)URL.revokeObjectURL(activeUrl);activeUrl=null;shown='';}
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
    if(file.type==='application/pdf'){v=el('iframe',media);v.title=file.name;}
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
  arrangement.onchange=()=>{split=arrangement.value==='Split';modal=false;layout();};
  renderer.onchange=async()=>{three=renderer.value==='3D';space.hidden=!three;flat.hidden=three;resize();
    if(three&&!camera&&!loading){loading=true;try{const {makeCamera}=await import('./camera.mjs');const c=await makeCamera(space,W,H,nodes,edges);if(!d.open)c.dispose();else {camera=c;camera.focus(selected,true);}}
      catch(e){notice.textContent='3D unavailable: '+e.message;renderer.value='2D';three=false;space.hidden=true;flat.hidden=false;}finally{loading=false;}}};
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
  d.showModal();ratio(proportion);index=Math.max(0,current().findIndex(f=>f.preview));choose(selected);layout();stage.focus();
  function state(){
    const exhibit=current()[index];
    return {active:d.open,renderer:renderer.value,layout:arrangement.value,nodeId:selected?.id,pageId:ui.currentPage?.getId(),tree:routes[routeIndex()]?.tree,branch:routes[routeIndex()]?.branch,...(three?camera?.status():{}),
      exhibit:exhibit?.name,viewer:panel.hidden?null:media.firstElementChild?.tagName.toLowerCase()};
  }
  return {
    refreshMarker(id){const node=nodes.find(n=>n.id===id);if(node)updateMarker(node);},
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
