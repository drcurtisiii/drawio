import {createRelayClient} from './diagram-relay.mjs';

export function attach(ui) {
  const graph = ui.editor.graph;
  const model = graph.getModel();
  const xml = () => ui.getFileData(true,false,false,null,true,false,null,null,null,true);
  const status = document.createElement('output');
  const dialog = document.createElement('dialog');
  dialog.style.cssText = 'width:min(420px,88vw);border:1px solid #abb6bd;border-radius:10px;padding:20px;font:15px system-ui;color:#193144';
  const heading = document.createElement('h2');
  heading.textContent = 'Diagram workspace';
  dialog.append(heading);
  document.body.append(dialog);
  function button(label, action) {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.style.cssText = 'display:block;width:100%;text-align:left;padding:8px;margin:4px 0;cursor:pointer';
    btn.onclick = async () => {
      try { status.textContent = ''; await action(); }
      catch (err) { if(err.name !== 'AbortError') status.textContent = err.message; }
    };
    dialog.append(btn);
    return btn;
  }
  const menu = document.createElement('button');
  menu.textContent = 'Workspace';
  menu.style.cssText = 'position:fixed;right:12px;bottom:32px;z-index:20;border:0;background:#174464;color:white;padding:8px 15px;border-radius:5px;cursor:pointer';
  menu.onclick = () => dialog.showModal();
  document.body.append(menu);

  async function revision() {
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(xml()));
    return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,'0')).join('');
  }
  async function execute({action,input={}}) {
    if(action === 'schema') return {actions:{read:'Returns current multipage draw.io XML, selected cell IDs and revision',add_shape:'{revision,label,x,y,width?,height?} on current page',connect:'{revision,from,to,label?} on current page',set_label:'{revision,id,label}',move:'{revision,id,dx,dy} in diagram units',add_page:'{revision,name}',select_page:'{revision,id}'},coordinates:'Diagram units. Read again after edits.'};
    if(action === 'read') return {xml:xml(),pages:(ui.pages||[]).map(p=>({id:p.getId(),name:p.getName()})),currentPage:ui.currentPage?.getId(),selection:graph.getSelectionCells().map(c=>c.id),revision:await revision()};
    if(input.revision !== await revision()) throw Error('Diagram changed. Read it again.');
    const cell = id => {const c=model.getCell(id); if(!c)throw Error('Unknown cell'); return c;};
    const number = x=>{if(!Number.isFinite(x))throw Error('Expected a number');return x;};
    let result;
    model.beginUpdate();
    try {
      if(action === 'add_shape') result=graph.insertVertex(graph.getDefaultParent(),null,String(input.label??''),number(input.x),number(input.y),number(input.width??140),number(input.height??60),'rounded=1;whiteSpace=wrap;html=0;');
      else if(action === 'add_page') ui.insertPage(ui.createPage(String(input.name||'Page'),ui.createPageId()));
      else if(action === 'select_page') {const page=ui.getPageById(input.id);if(!page)throw Error('Unknown page');ui.selectPage(page);}
      else if(action === 'connect') result=graph.insertEdge(graph.getDefaultParent(),null,String(input.label??''),cell(input.from),cell(input.to));
      else if(action === 'set_label') graph.cellLabelChanged(cell(input.id),String(input.label),false);
      else if(action === 'move') graph.moveCells([cell(input.id)],number(input.dx),number(input.dy));
      else throw Error('Unknown action');
    } finally {model.endUpdate();}
    return {id:result?.id,revision:await revision()};
  }
  window.DiagramAgent = {execute};
  const client = createRelayClient({execute,onChange:s=>{status.textContent=s.on?'AI connection: '+s.status:'AI disconnected';}});
  button('Copy AI connection prompt', async()=>{
    const code=client.begin();
    const prompt='Connect to my open CLF Diagrams tab. Read '+location.origin+'/.well-known/agent.json and use session '+code+' at '+location.origin+'/api/agent. Start with schema, then read. Ask me what to draw or change.';
    try {await navigator.clipboard.writeText(prompt);status.textContent='Connection prompt copied.';} catch {window.prompt('Copy the connection prompt',prompt);}
  });
  button('Disconnect AI',()=>client.stop());

  function offerInstall(){
    if(!window.clfInstall || localStorage.getItem('clf-install-offered')) return;
    localStorage.setItem('clf-install-offered','1');
    const offer=document.createElement('button');
    offer.textContent='Install CLF Diagrams';offer.style.cssText='position:fixed;right:102px;bottom:32px;z-index:20;padding:8px';
    offer.onclick=async()=>{await window.clfInstall.prompt();offer.remove();window.clfInstall=null;};
    document.body.append(offer);
  }
  offerInstall();
  window.addEventListener('beforeinstallprompt',offerInstall);
  let folder;
  async function directory(){
    if(!window.showDirectoryPicker) throw Error('Choose a synced folder in desktop Chrome or Edge.');
    return folder ||= await window.showDirectoryPicker({mode:'readwrite',id:'clf-diagrams'});
  }
  async function write(dir,name,data){const handle=await dir.getFileHandle(name,{create:true});const stream=await handle.createWritable();await stream.write(data);await stream.close();}
  function projectName(){
    const name=window.prompt('Diagram name',ui.getCurrentFile()?.getTitle()?.replace(/\.drawio$/i,'') || 'Diagram')?.trim();
    if(!name) throw new DOMException('Cancelled','AbortError');
    if(/[<>:"/\\|?*\x00-\x1f]/.test(name)||name.startsWith('.')||name.endsWith('.'))throw Error('Choose a valid file name.');
    return name;
  }
  button('Save version to a synced Dropbox folder',async()=>{
    const dir=await directory(),name=projectName(),data=xml();
    const history=await (await dir.getDirectoryHandle('.diagram-versions',{create:true})).getDirectoryHandle(name,{create:true});
    await write(history,new Date().toISOString().replaceAll(':','-')+'-'+crypto.randomUUID().slice(0,8)+'.drawio',data);
    await write(dir,name+'.drawio',data);
    status.textContent='Diagram and version saved in '+dir.name;
  });
  async function choose(items,label){
    if(!items.length)throw Error('No '+label+' available.');
    const select=document.createElement('select');
    for(const item of items)select.add(new Option(item.label,item.id));
    const pick=document.createElement('dialog'),ok=document.createElement('button'),cancel=document.createElement('button');
    ok.textContent='Open';cancel.textContent='Cancel';pick.append(select,ok,cancel);dialog.append(pick);
    const answer=await new Promise(resolve=>{ok.onclick=()=>pick.close('open');cancel.onclick=()=>pick.close();pick.onclose=()=>resolve(pick.returnValue==='open'?select.value:null);pick.showModal();});
    pick.remove();if(!answer)throw new DOMException('Cancelled','AbortError');return answer;
  }
  async function restore(data,name){
    if(!window.confirm('Open '+name+' as a new diagram? Save any edits you want to keep first.')) return;
    ui.fileLoaded(new LocalFile(ui,data,name));
    dialog.close(); return true;
  }
  button('Open Dropbox version',async()=>{
    const root=await (await directory()).getDirectoryHandle('.diagram-versions');
    const names=[];for await(const [id,h] of root.entries())if(h.kind==='directory')names.push({id,label:id});
    const name=await choose(names,'diagrams'),dir=await root.getDirectoryHandle(name),versions=[];
    for await(const [id,h] of dir.entries())if(h.kind==='file')versions.push({id,label:id});
    versions.sort((a,b)=>b.id.localeCompare(a.id));
    const version=await choose(versions,'versions');
    await restore(await (await (await dir.getFileHandle(version)).getFile()).text(),name+'.drawio');
  });
  let accessKey, opened;
  async function db(action,input={}){
    accessKey ||= window.prompt('CLF Diagrams Dropbox access key');
    if(!accessKey)throw new DOMException('Cancelled','AbortError');
    const r=await fetch('/api/dropbox/'+action,{method:'POST',headers:{Authorization:'Bearer '+accessKey,'Content-Type':'application/json'},body:JSON.stringify(input)});
    const data=await r.json();if(!r.ok){if(r.status===401)accessKey=null;throw Error(data.error);}
    return data;
  }
  button('Save to firm Dropbox',async()=>{
    const file=ui.getCurrentFile();
    const name=opened?.file===file?opened.name:projectName();
    const rev=opened?.file===file?opened.rev:undefined;
    const data=await db('save',{name,rev,xml:xml()});
    opened={name,rev:data.rev,file};status.textContent='Saved '+name+' to firm Dropbox.';
  });
  button('Open from firm Dropbox',async()=>{
    const list=await db('list');
    const name=await choose(list.items.map(i=>({id:i.name,label:i.name})),'diagrams');
    const versions=await db('versions',{name});
    const rev=await choose(versions.items.map(i=>({id:i.rev,label:i.date+' · '+i.rev})),'versions');
    const data=await db('open',{name,rev});
    if(await restore(data.xml,name+'.drawio'))opened={name,rev:list.items.find(i=>i.name===name).rev,file:ui.getCurrentFile()};
  });
  button('Copy firm diagram link',async()=>{
    if(!opened || opened.file!==ui.getCurrentFile())throw Error('Save or open this diagram in firm Dropbox first.');
    const link=new URL('/',location.origin);link.searchParams.set('diagram',opened.name);
    await navigator.clipboard.writeText(link.href);status.textContent='Link copied. Opening it requires the workspace key.';
  });
  const linkedName=new URLSearchParams(location.search).get('diagram');
  if(linkedName){
    menu.textContent='Open linked diagram';
    menu.onclick=async()=>{
      dialog.showModal();
      try {
        const data=await db('open',{name:linkedName});
        if(await restore(data.xml,linkedName+'.drawio')){
          opened={name:linkedName,rev:data.rev,file:ui.getCurrentFile()};menu.textContent='Workspace';menu.onclick=()=>dialog.showModal();
        }
      }catch(error){status.textContent=error.message;}
    };
  }
  async function token(){
    const r=await fetch('/api/google/token',{method:'POST'}),data=await r.json();
    if(!r.ok) throw Error(data.error||'Connect Google Drive first.');
    return data.accessToken;
  }
  button('Connect Google Drive',()=>window.open('/api/google/login','clf-drive','popup,width=540,height=700'));
  button('Save a copy to Google Drive',async()=>{
    const name=projectName()+'.drawio',auth=await token(),boundary='clf-'+crypto.randomUUID();
    const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',JSON.stringify({name,appProperties:{clfDiagram:'1'}}),'\r\n--'+boundary+'\r\nContent-Type: application/xml\r\n\r\n',xml(),'\r\n--'+boundary+'--\r\n']);
    const r=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',{method:'POST',headers:{Authorization:'Bearer '+auth,'Content-Type':'multipart/related; boundary='+boundary},body});    if(!r.ok)throw Error('Drive save failed ('+r.status+').');status.textContent='Saved '+name+' to Drive.';
  });
  button('Open from Google Drive',async()=>{
    const auth=await token(),headers={Authorization:'Bearer '+auth};
    const query=new URLSearchParams({q:"trashed = false and appProperties has { key='clfDiagram' and value='1' }",fields:'nextPageToken,files(id,name)',pageSize:'100'});
    const items=[];let next;
    do{if(next)query.set('pageToken',next);const r=await fetch('https://www.googleapis.com/drive/v3/files?'+query,{headers});if(!r.ok)throw Error('Drive listing failed.');const page=await r.json();items.push(...page.files.map(f=>({id:f.id,label:f.name})));next=page.nextPageToken;}while(next);
    const id=await choose(items,'Drive diagrams'),r=await fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?alt=media',{headers});
    if(!r.ok)throw Error('Drive download failed.');await restore(await r.text(),items.find(i=>i.id===id).label);
  });
  const attachments=document.createElement('input');attachments.type='file';attachments.multiple=true;
  const label=document.createElement('label');label.textContent='Attachments for portable HTML ';label.append(attachments);dialog.append(label);
  button('Download portable HTML',async()=>{
    const r=await fetch('/js/viewer-static.min.js');if(!r.ok)throw Error('Viewer download failed.');
    const viewer=await new Promise(async(resolve,reject)=>{try{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(new Blob([await r.text()],{type:'text/javascript'}));}catch(error){reject(error);}}),box=document.createElement('div');box.className='mxgraph';
    box.setAttribute('data-mxgraph',JSON.stringify({xml:xml(),toolbar:'pages zoom layers',resize:true,nav:true}));
    const links=document.createElement('section');
    for(const file of attachments.files){
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(reader.error);reader.onload=()=>resolve(reader.result);reader.readAsDataURL(file);});
      const a=document.createElement('a');a.textContent=file.name;a.download=file.name;a.href=data;links.append(a,document.createElement('br'));
    }
    const html='<!doctype html><meta charset="utf-8"><title>Diagram</title>'+box.outerHTML+links.outerHTML+'<script src="'+viewer+'"></script>';
    const href=URL.createObjectURL(new Blob([html],{type:'text/html'})),a=document.createElement('a');a.href=href;a.download='diagram.html';a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
  });
  button('Install app',async()=>{if(window.clfInstall){await window.clfInstall.prompt();window.clfInstall=null;}else status.textContent='Use Install app or Add to Home Screen in your browser menu.';});
  button('Close',()=>dialog.close());
  status.setAttribute('role','status');dialog.append(status);
}
