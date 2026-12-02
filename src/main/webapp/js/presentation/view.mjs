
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
      button(row,f.preview?'Preview selected':'Use as preview',()=>save(all.map((v,j)=>({...v,preview:i===j}))));
      button(row,'Remove',()=>save(all.filter((_,j)=>i!==j)));});}
  input.onchange=async()=>{input.disabled=true;try{
    const added=await Promise.all([...input.files].map(async f=>({name:f.name,type:f.type||'application/octet-stream',data:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(f);})})));
    save([...files(g,c),...added]);input.value='';
  }catch(err){message.textContent=err.message;}finally{input.disabled=false;}};
  button(d,'Done',()=>d.close());d.onclose=()=>d.remove();draw();d.showModal();
}
export function present(ui){
  const graph=ui.editor.graph,bounds=graph.getGraphBounds(),scale=graph.view.scale;
  const svg=graph.getSvg('#ffffff',1,0,false,false,true);
  const W=parseFloat(svg.getAttribute('width'))||1,H=parseFloat(svg.getAttribute('height'))||1;
  const nodes=[];
  graph.view.states.visit((id,s)=>{if(graph.model.isVertex(s.cell))nodes.push({id:s.cell.id,cell:s.cell,x:(s.x-bounds.x)/scale,y:(s.y-bounds.y)/scale,w:s.width/scale,h:s.height/scale});});
  const d=el('dialog',document.body);d.className='clf-present';
  const toolbar=el('header',d),body=el('main',d),stage=el('div',body);stage.className='stage';stage.tabIndex=0;
  const flat=el('div',stage),space=el('div',stage);flat.className='projection';space.className='projection';space.hidden=true;
  const flatSvg=document.importNode(svg,true);flat.append(flatSvg);
  let selected=nodes.find(n=>n.cell===graph.getSelectionCell()),index=0,split=false,three=false,modal=false,camera,loading,flatZoom=1,dx=0,dy=0,activeUrl,shown='',returnFocus;
  const divider=el('div',body);divider.className='grip';divider.tabIndex=0;divider.setAttribute('role','separator');divider.setAttribute('aria-label','Resize diagram and exhibit');divider.setAttribute('aria-orientation','vertical');
  for(const [key,val] of [['min',15],['max',85]])divider.setAttribute('aria-value'+key,val);
  const panel=el('section',body),heading=el('strong',panel),fileList=el('select',panel),media=el('div',panel);panel.className='exhibit';media.className='media';fileList.ariaLabel='Exhibit';
  const close=button(panel,'Close exhibit',()=>{modal=false;layout();returnFocus?.focus();});
  const selector=el('select',toolbar);selector.ariaLabel='Diagram node';
  selector.add(new Option('Select a node',''));for(const n of nodes)selector.add(new Option(name(graph,n.cell),n.id));
  selector.onchange=()=>choose(nodes.find(n=>n.id===selector.value));
  const renderer=el('select',toolbar);renderer.ariaLabel='Diagram renderer';['2D','3D'].forEach(v=>renderer.add(new Option(v,v)));
  const arrangement=el('select',toolbar);arrangement.ariaLabel='Exhibit layout';['Regular','Split'].forEach(v=>arrangement.add(new Option(v,v)));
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
  function choose(n){if(selected!==n){selected=n;index=Math.max(0,current().findIndex(f=>f.preview));}selector.value=n?.id||'';display();}
  function resize(){const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;
    const s=Math.min(w/W,h/H)*.94*flatZoom;
    flatSvg.style.cssText='position:absolute;left:50%;top:50%;transform:translate(calc(-50% + '+dx+'px),calc(-50% + '+dy+'px)) scale('+s+');';
    camera?.resize();}
  function ratio(p){proportion=Math.min(85,Math.max(15,p));body.style.setProperty('--ratio',proportion+'%');divider.setAttribute('aria-valuenow',String(Math.round(proportion)));}
  function layout(){body.classList.toggle('split',split);divider.hidden=!split;panel.hidden=!split&&!modal;close.hidden=split;open.hidden=split;display();resize();}
  arrangement.onchange=()=>{split=arrangement.value==='Split';modal=false;layout();};
  renderer.onchange=async()=>{three=renderer.value==='3D';space.hidden=!three;flat.hidden=three;resize();
    if(three&&!camera&&!loading){loading=true;try{const {makeCamera}=await import('./camera.mjs');const c=await makeCamera(space,svg,W,H);if(!d.open)c.dispose();else camera=c;}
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
  stage.onpointerup=e=>{if(!start)return;const moved=Math.hypot(e.clientX-start[0],e.clientY-start[1]);start=null;if(moved>4)return;
    const r=flatSvg.getBoundingClientRect(),p=three?camera?.pick(e.clientX,e.clientY):[(e.clientX-r.left)*W/r.width,(e.clientY-r.top)*H/r.height];
    if(!p)return;const n=nodes.filter(n=>p[0]>=n.x&&p[0]<=n.x+n.w&&p[1]>=n.y&&p[1]<=n.y+n.h).sort((a,b)=>a.w*a.h-b.w*b.h)[0];if(n)choose(n);};
  stage.addEventListener('wheel',e=>{if(!three){e.preventDefault();if(e.shiftKey){dx-=e.deltaY;resize();}else zoom(e.deltaY<0?1.1:1/1.1);}},{passive:false});
  stage.onkeydown=e=>{if(e.key==='Home')fit();else if(['+','=','-'].includes(e.key))zoom(e.key==='-'?1/1.2:1.2);else if(!three&&e.key.startsWith('Arrow')){dx+=({ArrowLeft:32,ArrowRight:-32}[e.key]||0);dy+=({ArrowUp:32,ArrowDown:-32}[e.key]||0);resize();}else return;e.preventDefault();};
  d.oncancel=e=>{if(modal){e.preventDefault();close.click();}};
  const observer=new ResizeObserver(resize);observer.observe(stage);
  d.onclose=()=>{clear();observer.disconnect();camera?.dispose();d.remove();};
  d.showModal();ratio(proportion);index=Math.max(0,current().findIndex(f=>f.preview));choose(selected);layout();stage.focus();
  function state(){
    const exhibit=current()[index];
    return {active:d.open,renderer:renderer.value,layout:arrangement.value,nodeId:selected?.id,
      exhibit:exhibit?.name,viewer:panel.hidden?null:media.firstElementChild?.tagName.toLowerCase()};
  }
  return {
    get active(){return d.open;},state,close:()=>d.close(),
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
