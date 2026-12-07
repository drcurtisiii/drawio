import {canPreview} from './presentation/markers.mjs';
import {driveClient} from './clf-drive.mjs';
import {recovery} from './clf-recovery.mjs';
import {withProgress,readText,readFile} from './clf-progress.mjs';
import {createRelayClient} from './diagram-relay.mjs';

export function attach(ui) {
  const graph = ui.editor.graph;
  const model = graph.getModel();
  const xml = () => ui.getFileData(true,false,false,null,true,false,null,null,null,true);
  const status = document.createElement('output');
  const dialog = document.createElement('dialog');
  // Look and layout follow CLF Timeline Studio; the rules are in presentation/clf-theme.css (loaded through view.css below).
  dialog.className = 'clf-ui clf-dialog';
  const closeCorner = document.createElement('button');
  closeCorner.type = 'button';closeCorner.className = 'clf-close';closeCorner.textContent = '×';
  closeCorner.setAttribute('aria-label','Close workspace');closeCorner.onclick = () => dialog.close();
  const eyebrow = document.createElement('div');
  eyebrow.className = 'clf-eyebrow';eyebrow.textContent = 'CLF Diagrams';
  const heading = document.createElement('h2');
  heading.textContent = 'Diagram workspace';
  // Where this diagram was last saved from the Workspace since the page loaded. Kept in memory only, so it never claims a save it did not see.
  const savedLine = document.createElement('p');
  savedLine.className = 'clf-saved';savedLine.setAttribute('role','status');
  let lastSaved;
  function showSaved() {
    const s = lastSaved?.file === ui.getCurrentFile() ? lastSaved : null;
    savedLine.textContent = s ? 'Last saved to '+s.where+' as '+s.name+' at '+s.at.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})+'.'
      : 'Not saved from this workspace since the page loaded.';
  }
  let afterSave = () => {};
  function noteSaved(file, where, name) {lastSaved = {file, where, name, at:new Date()};showSaved();afterSave();}
  showSaved();
  dialog.append(closeCorner, eyebrow, heading, savedLine);
  document.body.append(dialog);
  // Buttons go into the row of the section opened most recently.
  let group = dialog;
  function section(title, help) {
    const box = document.createElement('div'), h = document.createElement('h3'), row = document.createElement('div');
    box.className = 'clf-section';h.textContent = title;row.className = 'clf-row';box.append(h);
    if(help){const p = document.createElement('p');p.textContent = help;box.append(p);}
    box.append(row);dialog.append(box);group = row;
    return box;
  }
  function button(label, action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.onclick = async () => {
      try { status.textContent = ''; await action(); }
      catch (err) { if(err.name !== 'AbortError') status.textContent = err.message; }
    };
    group.append(btn);
    return btn;
  }
  section('Present','Attach files to a node, then present the diagram with its exhibits.');
  const sheet=document.createElement('link');
  sheet.rel='stylesheet';
  sheet.href=new URL('./presentation/view.css',import.meta.url);
  document.head.append(sheet);
  // Our dialogs sit outside draw.io's container, so mirror its dark mode onto the page root for clf-theme.css.
  const syncDark=()=>document.documentElement.classList.toggle('clf-dark',!!Editor.isDarkMode());
  syncDark();
  ui.addListener('darkModeChanged',syncDark);
  button('Attach or manage node exhibits',async()=>{
    const {exhibits}=await import('./presentation/view.mjs');
    dialog.close();exhibits(ui);
  });
  let presentation,upload,starting;
  // Opening takes a moment (attachment thumbnails load first), so a second click waits for the first.
  async function startPresentation(){
    if(presentation?.active)return presentation;
    starting||=(async()=>{
      const {present}=await import('./presentation/view.mjs');
      if(dialog.open) dialog.close();
      return presentation=await present(ui,switchPresentationPage);
    })().finally(()=>{starting=null;});
    return starting;
  }
  async function switchPresentationPage(id,renderer,layout){
    if(id&&ui.currentPage?.getId()!==id){
      const page=ui.getPageById(id);if(!page)throw Error('Unknown page ID');
      if(presentation?.active)presentation.close();ui.selectPage(page);
    }
    return (await startPresentation()).setMode(renderer,layout);
  }
  button('Present diagram',startPresentation).className='clf-primary';
  const presentAction=ui.actions.get('presentationMode');
  if(presentAction) presentAction.funct=startPresentation;
  const menu = document.createElement('button');
  menu.type = 'button';
  menu.textContent = 'Workspace';
  menu.className = 'clf-ui clf-launcher';
  menu.style.cssText = 'right:12px;bottom:32px';
  menu.onclick = showWorkspace;
  document.body.append(menu);

  async function revision() {
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(xml()));
    return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,'0')).join('');
  }
  // True while a diagram opened from a share link is on screen. Nothing may change it, and no AI may be connected to it.
  let viewOnly = false;
  async function execute({action,input={}}) {
    if(viewOnly)throw Error('This is a shared, view-only diagram.');
    if(action === 'schema') return {actions:{...driveSchema,
      'diagram-status':'Compact title, revision and pages, including large diagrams',
      'begin-local-open':'{revision,name,size,sha256} Start a UTF-8 draw.io file upload; size in bytes, max 128 MiB',
      'append-local-open':'{uploadId,offset,base64} Append a chunk, up to 2 MiB decoded; returns next byte offset',
      'finish-local-open':'{uploadId} Verify hash and original revision and open the completed file',
      'present-diagram':'{renderer:"2D"|"3D",layout:"Regular"|"Split",pageId?}',
      'navigate-presentation':'{direction: previous|next|next-fork} Move within the active tab',
      'find-presentation-nodes':'{query} Search current presentation page for node IDs and exhibit filenames',
      'set-node-thumbnail':'{revision,nodeId,filename} Set a unique image, PDF or MP4 exhibit filename on the current page; null clears the thumbnail. Returns the new revision. Save to persist.',
      'show-node-exhibit':'{nodeId,filename?} Select a node and display its exhibit',
      'presentation-status':'{} Read current presentation mode, selected node, filename and viewer',
      read:'Returns current multipage draw.io XML, selected cell IDs and revision',add_shape:'{revision,label,x,y,width?,height?} on current page',connect:'{revision,from,to,label?} on current page',set_label:'{revision,id,label}',move:'{revision,id,dx,dy} in diagram units',add_page:'{revision,name}',select_page:'{revision,id}'},coordinates:'Diagram units. Read again after edits.'};
    if(action==='diagram-status')return {title:ui.getCurrentFile()?.getTitle(),revision:await revision(),
      pages:(ui.pages||[]).map(p=>({id:p.getId(),name:p.getName()}))};
    if(action==='begin-local-open'){
      if(input.revision!==await revision())throw Error('Diagram changed. Read diagram-status again.');
      if(typeof input.name!=='string'||!input.name.toLowerCase().endsWith('.drawio')||
        !Number.isSafeInteger(input.size)||input.size<1||input.size>128*1024*1024||
        !/^[0-9a-f]{64}$/.test(input.sha256))throw Error('Invalid draw.io upload metadata');
      upload={id:crypto.randomUUID(),name:input.name,size:input.size,hash:input.sha256,revision:input.revision,offset:0,chunks:[]};
      return {uploadId:upload.id,offset:0};
    }
    if(action==='append-local-open'||action==='finish-local-open'){
      if(!upload||input.uploadId!==upload.id)throw Error('Unknown upload');
      if(action==='append-local-open'){
        if(input.offset!==upload.offset)throw Error('Expected byte offset '+upload.offset);
        if(typeof input.base64!=='string'||input.base64.length>2796204)throw Error('Invalid chunk');
        const bytes=Uint8Array.from(atob(input.base64),c=>c.charCodeAt(0));
        if(!bytes.length||bytes.length>2097152||upload.offset+bytes.length>upload.size)throw Error('Invalid chunk length');
        upload.chunks.push(bytes);upload.offset+=bytes.length;return {offset:upload.offset};
      }
      if(upload.offset!==upload.size)throw Error('Incomplete file');
      const bytes=await new Blob(upload.chunks).arrayBuffer();
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(digest!==upload.hash)throw Error('File checksum mismatch');
      const data=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      const doc=new DOMParser().parseFromString(data,'application/xml');
      if(!['mxfile','mxGraphModel'].includes(doc.documentElement.nodeName))throw Error('Invalid draw.io XML');
      if(upload.revision!==await revision())throw Error('The current diagram changed during upload.');
      if(ui.getCurrentFile()?.isModified())throw Error('Save current edits before opening a different diagram.');
      if(presentation?.active)presentation.close();
      if(dialog.open)dialog.close();
      ui.fileLoaded(new LocalFile(ui,data,upload.name));upload=null;
      return {title:ui.getCurrentFile()?.getTitle(),sha256:digest};
    }
    if(action==='present-diagram'){
      return switchPresentationPage(input.pageId,input.renderer,input.layout);
    }
    if(action==='navigate-presentation'){if(!presentation?.active)throw Error('Start presentation first');return presentation.navigate(input.direction);}
    if(action==='presentation-status')return presentation?.active?presentation.state():{active:false};
    if(action==='find-presentation-nodes'||action==='show-node-exhibit'){
      if(!presentation?.active)throw Error('Start present-diagram first');
      if(action==='find-presentation-nodes')return presentation.find(String(input.query||''));
      return presentation.select(input.nodeId,input.filename);
    }
    if(action === 'read') return {xml:xml(),pages:(ui.pages||[]).map(p=>({id:p.getId(),name:p.getName()})),currentPage:ui.currentPage?.getId(),selection:graph.getSelectionCells().map(c=>c.id),revision:await revision()};
    if(Object.hasOwn(driveSchema,action)){
      const allowed=action==='save-to-google-drive'?['revision','asNewFile','name']:action==='open-google-drive-project'?['revision','fileId']:action==='share-view-only-link'?['revision']:[];
      if(Object.keys(input).some(key=>!allowed.includes(key)))throw Error('Unexpected command field.');
      if(action==='google-drive-status')return drive.status();
      if(action==='list-google-drive-projects')return drive.list();
      if(input.revision!==await revision())throw Error('Diagram changed. Read it again.');
      if(action==='save-to-google-drive')return saveDrive(input);
      if(action==='share-view-only-link'){const made=await shareDrive();return {shared:true,expiresAt:made.expiresAt,note:'The link is on the user\'s screen for them to copy. It is not sent through this connection.'};}
      return openDrive(input.fileId,input.revision);
    }
    if(action==='set-node-thumbnail'){
      const {nodeId,filename}=input;
      if(typeof nodeId!=='string'||(filename!==null&&typeof filename!=='string'))throw Error('Specify a nodeId and a filename or null.');
      if(input.revision!==await revision())throw Error('Diagram changed. Read diagram-status again.');
      const node=model.getCell(nodeId);
      if(!node||!model.isVertex(node))throw Error('Unknown node on current page.');
      const all=JSON.parse(graph.getAttributeForCell(node,'clfExhibits','[]'));
      const matches=all.filter(file=>file.name===filename);
      if(filename!==null&&(matches.length!==1||!canPreview(matches[0])))throw Error('Choose one uniquely named image, PDF or MP4 attached to this node.');
      if(all.some(file=>Boolean(file.preview)!==(file===matches[0]))){
        graph.setAttributeForCell(node,'clfExhibits',JSON.stringify(all.map(file=>({...file,preview:file===matches[0]}))));
        if(presentation?.active)await presentation.refreshMarker(nodeId);
      }
      return {nodeId,filename,revision:await revision()};
    }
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
  // AI launcher: the button keeps its label; the status line beside it reports only what the relay client knows
  // (relay-client states: off, connecting, listening, working, unreachable, refused, expired, plus its command count).
  // The launcher looks and behaves like the one in CLF Timeline Studio: a pill with the agent icon that turns green while
  // listening (click starts and copies the prompt, click again stops), plus a Prompt button to copy the line again.
  const aiBox=document.createElement('span'),aiButton=document.createElement('button'),aiLabel=document.createElement('span'),
    aiPrompt=document.createElement('button'),aiStatus=document.createElement('output');
  let copied=false,reached=false;
  function aiLine(s){
    if(!s.on){
      if(s.status==='refused')return 'Connection failed: '+(s.detail||'refused');
      if(s.status==='expired')return 'AI off — session expired';
      return 'AI off — not listening';
    }
    if(s.status==='listening'||s.status==='working')reached=true;
    if(s.status==='unreachable'){if(!reached)return 'Connection failed: relay unreachable — retrying';return s.detail&&s.detail!=='Reconnecting…'?'Connection failed: '+s.detail:'Connection lost — reconnecting…';}
    if(s.status==='connecting')return 'Connecting…';
    if(s.status==='working')return 'AI working…';
    if(s.commands>0)return 'AI connected';
    return copied?'Prompt copied — waiting for your AI':'Listening — waiting for your AI';
  }
  function renderAi(s){
    const text=aiLine(s);
    aiStatus.textContent=text;
    aiStatus.className='clf-status'+(s.on&&(s.status==='listening'||s.status==='working')?' clf-ok':'');
    aiButton.classList.toggle('clf-listening',!!s.on);
    aiButton.setAttribute('aria-pressed',String(!!s.on));
    aiButton.setAttribute('aria-label',s.on?'AI on — stop listening':'Work with your AI');
    aiButton.title=s.on?'AI is listening. Click to stop.':'Turn AI on and copy a line to paste into your AI';
    aiLabel.textContent=s.on?'AI on':'Work with your AI';
    aiPrompt.hidden=!s.on;
  }
  const client = createRelayClient({execute,onChange:s=>{
    if(!s.on)copied=reached=false;
    status.textContent=s.on?'AI connection: '+s.status:'AI disconnected';
    renderAi(s);
  }});
  async function copyAiPrompt(){
    if(viewOnly)throw Error('A shared diagram is view only. Save a copy to work on it with your AI.');
    const code=client.begin();
    const prompt='Connect to my open CLF Diagrams tab. Read '+location.origin+'/.well-known/agent.json and use session '+code+' at '+location.origin+'/api/agent. Start with schema, then read. Ask me what to draw or change.';
    try {await navigator.clipboard.writeText(prompt);status.textContent='Connection prompt copied.';} catch {window.prompt('Copy the connection prompt',prompt);}
    copied=true;renderAi(client.state);
  }
  section('Work with your AI','Copy a one-time line for your own AI. It can then read and edit this open diagram until you disconnect.');
  button('Copy AI connection prompt',copyAiPrompt);
  aiBox.className='clf-ui clf-ai';
  const aiIcon=document.createElement('img');
  aiIcon.src=new URL('../images/clf-agent-icon.png',import.meta.url);aiIcon.alt='';aiIcon.width=aiIcon.height=26;
  aiButton.type=aiPrompt.type='button';
  aiButton.className='clf-ai-button';aiButton.append(aiIcon,aiLabel);
  aiPrompt.textContent='Prompt';aiPrompt.className='clf-small';aiPrompt.title='Copy the line for this listening session';
  aiStatus.setAttribute('role','status');aiStatus.setAttribute('aria-live','polite');
  const aiFail=err=>{status.textContent=err.message;};
  aiButton.onclick=()=>{if(client.state.on)client.stop();else copyAiPrompt().catch(aiFail);};
  aiPrompt.onclick=()=>copyAiPrompt().catch(aiFail);
  aiBox.append(aiButton,aiPrompt,aiStatus);
  renderAi(client.state);
  (ui.menubar?.container || menu.parentNode).append(aiBox);
  if(!ui.menubar?.container)aiBox.style.cssText+=';position:fixed;right:12px;bottom:72px;z-index:20';
  button('Disconnect AI',()=>client.stop());

  function offerInstall(){
    if(!window.clfInstall || localStorage.getItem('clf-install-offered')) return;
    localStorage.setItem('clf-install-offered','1');
    const offer=document.createElement('button');
    offer.type='button';offer.textContent='Install CLF Diagrams';offer.className='clf-ui clf-launcher';offer.style.cssText='right:130px;bottom:32px';
    offer.onclick=async()=>{await window.clfInstall.prompt();offer.remove();window.clfInstall=null;};
    document.body.append(offer);
  }
  offerInstall();
  window.addEventListener('beforeinstallprompt',offerInstall);
  let folder, synced;
  async function saveChoice(previous, requested){
    if(!previous)return 'new';
    if(requested!==undefined){
      if(typeof requested!=='boolean')throw Error('asNewFile must be true or false.');
      return requested?'new':'overwrite';
    }
    return choose([{id:'overwrite',label:'Overwrite — new version of '+previous.name},{id:'new',label:'Save with a new name'}],'save options','Save');
  }
  function differentName(name,previous){
    if(previous && name.toLowerCase()===previous.name.toLowerCase())throw Error('Choose a different name for the new file.');
    return name;
  }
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
  section('Synced folder on this computer','Save the diagram and a dated version into a Dropbox folder you pick. Desktop Chrome or Edge only.');
  const syncSave=button('Save version to a synced Dropbox folder',async()=>{
    const dir=await directory(),file=ui.getCurrentFile(),previous=synced?.file===file?synced:null;
    const overwrite=await saveChoice(previous)==='overwrite';
    const name=overwrite?previous.name:differentName(projectName(),previous),data=xml();
    if(!overwrite){
      try{await dir.getFileHandle(name+'.drawio');throw Error('That name already exists. Choose another name.');}
      catch(error){if(error.name!=='NotFoundError')throw error;}
    }
    await withProgress('Saving '+name+' to '+dir.name,async p=>{
      const history=await (await dir.getDirectoryHandle('.diagram-versions',{create:true})).getDirectoryHandle(name,{create:true});
      await write(history,new Date().toISOString().replaceAll(':','-')+'-'+crypto.randomUUID().slice(0,8)+'.drawio',data);p.set(.5);
      await write(dir,name+'.drawio',data);
    });
    synced={file,name};
    status.textContent='Diagram and version saved in '+dir.name;noteSaved(file,'the synced folder '+dir.name,name+'.drawio');
  });
  async function choose(items,label,verb='Open'){
    if(!items.length)throw Error('No '+label+' available.');
    const select=document.createElement('select');
    for(const item of items)select.add(new Option(item.label,item.id));
    const pick=document.createElement('dialog'),ok=document.createElement('button'),cancel=document.createElement('button');
    const title=document.createElement('h3'),foot=document.createElement('div');
    pick.className='clf-ui clf-dialog';title.textContent='Choose from '+label;select.style.width='100%';select.setAttribute('aria-label',label);
    foot.className='clf-actions';ok.className='clf-primary';ok.type=cancel.type='button';
    ok.textContent=verb;cancel.textContent='Cancel';foot.append(cancel,ok);pick.append(title,select,foot);document.body.append(pick);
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
    const data=await withProgress('Opening '+name,async p=>readFile(await (await dir.getFileHandle(version)).getFile(),p.set));
    if(await restore(data,name+'.drawio'))synced={name,file:ui.getCurrentFile()};
  });
  let accessKey, opened;
  // Every firm Dropbox request shows the loader (label), after the key is asked for, so the prompt is never behind it.
  async function db(action,input={},label='Firm Dropbox'){
    accessKey ||= window.prompt('CLF Diagrams Dropbox access key');
    if(!accessKey)throw new DOMException('Cancelled','AbortError');
    const run=async p=>{
      const r=await fetch('/api/dropbox/'+action,{method:'POST',headers:{Authorization:'Bearer '+accessKey,'Content-Type':'application/json'},body:JSON.stringify(input)});
      const data=JSON.parse(await readText(r,p.set));if(!r.ok){if(r.status===401)accessKey=null;throw Error(data.error);}
      return data;
    };
    return label===null?run({set(){}}):withProgress(label,run);
  }
  section('Firm Dropbox','Save to the firm database and keep every earlier version. Needs the workspace key.');
  const dbSave=button('Save to firm Dropbox',async()=>{
    const file=ui.getCurrentFile();
    const previous=opened?.file===file?opened:null;
    const overwrite=await saveChoice(previous)==='overwrite';
    const name=overwrite?previous.name:differentName(projectName(),previous);
    const rev=overwrite?previous.rev:undefined;
    const data=await db('save',{name,rev,xml:xml()},'Saving '+name+' to firm Dropbox');
    opened={name,rev:data.rev,file};status.textContent='Saved '+name+' to firm Dropbox.';noteSaved(file,'firm Dropbox',name);
  });
  const dbOpen=button('Open from firm Dropbox',async()=>{
    const list=await db('list',{},'Looking in firm Dropbox');
    const name=await choose(list.items.map(i=>({id:i.name,label:i.name})),'diagrams');
    const versions=await db('versions',{name},'Listing versions of '+name);
    const rev=await choose(versions.items.map(i=>({id:i.rev,label:i.date+' · '+i.rev})),'versions');
    const data=await db('open',{name,rev},'Opening '+name);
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
        const data=await db('open',{name:linkedName},'Opening '+linkedName);
        if(await restore(data.xml,linkedName+'.drawio')){
          opened={name:linkedName,rev:data.rev,file:ui.getCurrentFile()};menu.textContent='Workspace';menu.onclick=showWorkspace;
        }
      }catch(error){status.textContent=error.message;}
    };
  }
  const drive=driveClient();
  const driveSchema={
    'google-drive-status':'{}',
    'list-google-drive-projects':'{}',
    'save-to-google-drive':'{revision,name?,asNewFile?} First save requires name. For a repeat save choose false to overwrite or true plus a new name.',
    'open-google-drive-project':'{revision,fileId} Opens a listed diagram with user confirmation.',
    'share-view-only-link':"{revision} With user confirmation, puts a copy in the user's own Drive that anyone with the link can view, and shows the user the link."
  };
  const driveSection=section('Google Drive','Save to and open from your own Google Drive. This app sees only the diagrams it saved there.');
  const driveStatus=document.createElement('p');
  driveStatus.setAttribute('role','status');
  driveStatus.className='clf-status';
  driveSection.insertBefore(driveStatus,group);
  let activeDrive, savingDrive=false, account='';
  function storageKey(file){
    const firstPage=ui.pages?.[0]?.getId();
    if(!file || !firstPage)return null;
    return 'clf-drive:'+JSON.stringify([file.getTitle(),firstPage]);
  }
  function previousDrive(file){
    if(activeDrive?.file===file)return activeDrive;
    const key=storageKey(file);
    if(!key)return null;
    try{return JSON.parse(localStorage.getItem(key));}catch{return null;}
  }
  function remember(file,record){
    activeDrive={file,...record};
    const key=storageKey(file);
    if(key)try{localStorage.setItem(key,JSON.stringify(record));}catch{}
  }
  function showWorkspace(){showSaved();dialog.showModal();refreshDrive();}
  async function refreshDrive(){
    try{
      const state=await drive.status();
      account=state.connected?state.email||'':'';
      driveStatus.textContent='Google Drive · '+(state.connected?'Connected'+(state.email?' as '+state.email:''):state.configured?'Disconnected':'Configuration incomplete');
      driveStatus.classList.toggle('clf-ok',!!state.connected);
      connect.hidden=!state.configured||state.connected;
      disconnect.hidden=!state.connected;
      saveButton.disabled=openButton.disabled=insertButton.disabled=copyButton.disabled=!state.connected;
      shareButton.disabled=!state.connected||!state.sharing;
      shareButton.title=state.connected&&!state.sharing?'Share links are not set up on this site yet.':'';
      return state;
    }catch{driveStatus.textContent='Google Drive status unavailable';}
  }
  // Share: a copy of the diagram as it is now goes into CLF Diagrams / Shared in the person's own Drive, readable by link.
  const shareKey=file=>{const k=storageKey(file);return k&&k.replace('clf-drive:','clf-share:');};
  async function shareDrive(){
    const file=ui.getCurrentFile(),key=shareKey(file);
    let before=null;try{before=key&&JSON.parse(localStorage.getItem(key));}catch{}
    if(!window.confirm((before?'Update the shared copy of this diagram?':'Share this diagram by link?')+' Anyone who has the link can view the diagram and its exhibits without signing in. They cannot change it.'))throw new DOMException('Cancelled','AbortError');
    const name=(previousDrive(file)?.name||file?.getTitle()||'Diagram').replace(/\.drawio$/i,'')+'.drawio';
    status.textContent='Sharing…';
    const made=await withProgress('Sharing '+name,p=>drive.share(name,xml(),before?.id,p.set));
    const link=new URL('/',location.origin);link.searchParams.set('share',made.token);
    if(key)try{localStorage.setItem(key,JSON.stringify({id:made.id}));}catch{}
    status.textContent='Shared copy is in CLF Diagrams › Shared in your Google Drive.';
    const result={...made,link:link.href};
    showShare(result,key);
    return result;
  }
  function showShare(made,key){
    const d=document.createElement('dialog'),x=document.createElement('button'),eye=document.createElement('div'),h=document.createElement('h2'),
      text=document.createElement('p'),box=document.createElement('input'),row=document.createElement('div'),copy=document.createElement('button'),stop=document.createElement('button'),note=document.createElement('output');
    d.className='clf-ui clf-dialog clf-quick';
    x.type=copy.type=stop.type='button';x.className='clf-close';x.textContent='×';x.setAttribute('aria-label','Close');x.onclick=()=>d.close();
    eye.className='clf-eyebrow';eye.textContent='CLF Diagrams';h.textContent='View-only link';
    text.textContent='Anyone with this link can view this diagram and its exhibits, without signing in, until '+new Date(made.expiresAt).toLocaleDateString()+' or until you stop sharing. It shows the diagram as it is now; share again to update it. The copy is in CLF Diagrams › Shared in your Google Drive.';
    box.readOnly=true;box.value=made.link;box.style.width='100%';box.setAttribute('aria-label','Share link');box.onfocus=()=>box.select();
    row.className='clf-actions';copy.className='clf-primary';copy.textContent='Copy link';stop.textContent='Stop sharing';
    note.className='clf-status';note.setAttribute('role','status');note.style.display='block';
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(made.link);note.textContent='Link copied.';}catch{box.select();note.textContent='Press Ctrl+C to copy the selected link.';}};
    stop.onclick=async()=>{
      if(!window.confirm('Stop sharing? The link stops working and the shared copy moves to your Google Drive trash. Your own diagram is not touched.'))return;
      try{await drive.unshare(made.id);if(key)localStorage.removeItem(key);note.textContent='Sharing stopped. The link no longer opens the diagram.';copy.disabled=stop.disabled=true;}
      catch(err){note.textContent=err.message;}
    };
    row.append(stop,copy);d.append(x,eye,h,text,box,note,row);d.onclose=()=>d.remove();document.body.append(d);d.showModal();
  }
  // Copies diagrams from the firm Dropbox into the person's own Drive. Each copy is read back and compared before it counts.
  async function copyFromDropbox(){
    const list=await db('list',{},'Looking in firm Dropbox');
    if(!list.items.length)throw Error('There are no diagrams in the firm Dropbox.');
    const pick=await choose([{id:'*',label:'All '+list.items.length+' diagrams'},...list.items.map(i=>({id:'='+i.name,label:i.name}))],'firm Dropbox diagrams','Copy to my Google Drive');
    const names=pick==='*'?list.items.map(i=>i.name):[pick.slice(1)];
    const have=new Set((await withProgress('Looking in Google Drive',()=>drive.list())).map(f=>f.name.toLowerCase()));
    let copied=0;const skipped=[],failed=[];
    await withProgress('Copying to Google Drive',async p=>{
    for(const [i,name] of names.entries()){
      status.textContent='Copying '+(copied+skipped.length+failed.length+1)+' of '+names.length+': '+name;
      p.text('Copying '+(i+1)+' of '+names.length+': '+name);p.set(i/names.length);
      if(have.has((name+'.drawio').toLowerCase())){skipped.push(name);continue;}
      try{
        const data=await db('open',{name},null);
        const saved=await drive.save(name+'.drawio',data.xml,null,f=>p.set((i+f*.9)/names.length));
        if(await drive.open(saved.id)!==data.xml)throw Error('The copy did not read back the same.');
        copied++;have.add((name+'.drawio').toLowerCase());
      }catch(err){if(err.name==='AbortError')throw err;failed.push(name+' ('+err.message+')');}
    }
    });
    status.textContent='Copied '+copied+', skipped '+skipped.length+' already in your Drive, failed '+failed.length+'.'+(failed.length?' Failed: '+failed.join('; ')+'.':'')+' The newest version of each was copied; earlier versions stay in the firm Dropbox. Nothing was removed from Dropbox.';
  }
  async function saveDrive(input){
    if(savingDrive)throw Error('A Drive save is already in progress.');
    savingDrive=true;
    try{
      const file=ui.getCurrentFile(),previous=previousDrive(file);
      if(input && previous && typeof input.asNewFile!=='boolean')throw Error('Choose overwrite or save with a new name.');
      const overwrite=await saveChoice(previous,input?.asNewFile)==='overwrite';
      let name=previous?.name;
      if(!overwrite){
        const base=input?input.name:projectName();
        if(typeof base!=='string'||!base.trim())throw Error('A name is required.');
        name=differentName(base.trim().replace(/\.drawio$/i,'')+'.drawio',previous);
      }
      if(input && input.revision!==await revision())throw Error('Diagram changed. Read it again.');
      const saved=await withProgress('Saving '+name+' to Google Drive',p=>drive.save(name,xml(),overwrite?previous.id:null,p.set));
      if(ui.getCurrentFile()===file)remember(file,saved);
      status.textContent='Saved '+saved.name+' to Google Drive.';noteSaved(file,'Google Drive',saved.name);
      return saved;
    }finally{savingDrive=false;}
  }
  async function openDrive(requestedId,expectedRevision){
    if(expectedRevision && (typeof requestedId!=='string'||!requestedId))throw Error('fileId is required.');
    const files=await withProgress('Looking in Google Drive',()=>drive.list());
    const id=requestedId??await choose(files.map(f=>({id:f.id,label:f.name})),'Drive diagrams');
    const selected=files.find(f=>f.id===id);
    if(!selected)throw Error('Choose a listed diagram.');
    const data=await withProgress('Opening '+selected.name,p=>drive.open(id,p.set,selected.size));
    if(expectedRevision && expectedRevision!==await revision())throw Error('Diagram changed. Read it again.');
    if(!await restore(data,selected.name))throw Error('Open cancelled.');
    remember(ui.getCurrentFile(),selected);
    return selected;
  }
  async function insertFromDrive(){
    const target=ui.getCurrentFile(), page=ui.currentPage;
    const files=await withProgress('Looking in Google Drive',()=>drive.list());
    const id=await choose(files.map(f=>({id:f.id,label:f.name})),'Drive diagrams','Insert into current diagram');
    const xml=await withProgress('Opening '+(files.find(f=>f.id===id)?.name||'diagram'),p=>drive.open(id,p.set,files.find(f=>f.id===id)?.size));
    if(ui.getCurrentFile()!==target || ui.currentPage!==page)throw Error('The active diagram or page changed. Start the import again.');
    const bounds=graph.getGraphBounds(),view=graph.view;
    const x=graph.snap(Math.max(0,bounds.x/view.scale-view.translate.x)+4*graph.gridSize);
    const y=graph.snap(Math.max(0,(bounds.y+bounds.height)/view.scale-view.translate.y)+4*graph.gridSize);
    const cells=ui.importXml(xml,x,y,true,true);
    if(cells?.length){
      graph.setSelectionCells(cells);
      graph.scrollCellToVisible(cells[0]);
    }
    dialog.close();
  }
  async function showDrivePicker(actionButton){
    if(!dialog.open)dialog.showModal();
    await refreshDrive();
    if(actionButton.disabled){
      status.textContent='Connect Google Drive, then choose '+actionButton.textContent+'.';
      return;
    }
    actionButton.click();
  }
  ui.showWorkspaceDriveOpen=()=>showDrivePicker(openButton);
  ui.showWorkspaceDriveImport=()=>showDrivePicker(insertButton);
  const connect=button('Connect Google Drive',()=>window.open('/api/google/login','clf-drive','popup,width=540,height=700'));
  const disconnect=button('Disconnect Google Drive',async()=>{await drive.disconnect();await keep?.clearAll().catch(()=>{});await refreshDrive();});
  const saveButton=button('Save to Google Drive',()=>saveDrive());
  const openButton=button('Open from Google Drive',()=>openDrive());
  const insertButton=button('Insert into current diagram',insertFromDrive);
  const shareButton=button('Share view-only link',()=>shareDrive());
  const copyButton=button('Copy firm Dropbox diagrams to my Google Drive',copyFromDropbox);
  window.addEventListener('message',event=>{
    if(event.origin===location.origin && event.data?.type==='clf-diagrams-google')refreshDrive();
  });
  window.addEventListener('focus',()=>{if(dialog.open)refreshDrive();});
  const portable=section('Portable copy and install','Download one HTML file that opens the diagram offline, or install CLF Diagrams as an app.');
  const attachments=document.createElement('input');attachments.type='file';attachments.multiple=true;
  const label=document.createElement('label');label.textContent='Attachments for portable HTML ';label.append(attachments);portable.insertBefore(label,group);
  const htmlSave=button('Download portable HTML',()=>withProgress('Building portable HTML',async p=>{
    const r=await fetch('/js/viewer-static.min.js');if(!r.ok)throw Error('Viewer download failed.');
    const script=await readText(r,f=>p.set(f*.5));
    const viewer=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(new Blob([script],{type:'text/javascript'}));}),box=document.createElement('div');box.className='mxgraph';
    box.setAttribute('data-mxgraph',JSON.stringify({xml:xml(),toolbar:'pages zoom layers',resize:true,nav:true}));
    const links=document.createElement('section');
    for(const [i,file] of [...attachments.files].entries()){
      p.set(.5+.45*i/attachments.files.length);
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(reader.error);reader.onload=()=>resolve(reader.result);reader.readAsDataURL(file);});
      const a=document.createElement('a');a.textContent=file.name;a.download=file.name;a.href=data;links.append(a,document.createElement('br'));
    }
    const html='<!doctype html><meta charset="utf-8"><title>Diagram</title>'+box.outerHTML+links.outerHTML+'<script src="'+viewer+'"></script>';
    const href=URL.createObjectURL(new Blob([html],{type:'text/html'})),a=document.createElement('a');a.href=href;a.download='diagram.html';a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
  }));
  button('Install app',async()=>{if(window.clfInstall){await window.clfInstall.prompt();window.clfInstall=null;}else status.textContent='Use Install app or Add to Home Screen in your browser menu.';});
  status.setAttribute('role','status');status.className='clf-muted';status.style.display='block';dialog.append(status);
  group=document.createElement('div');group.className='clf-actions';dialog.append(group);
  button('Close',()=>dialog.close());

  // Quick buttons in the free space right of the menus. Each one runs the same handler as its Workspace button.
  async function openLocalFile(){
    const input=document.createElement('input');input.type='file';input.accept='.drawio,.xml';
    const file=await new Promise(resolve=>{input.onchange=()=>resolve(input.files[0]);input.oncancel=()=>resolve(null);input.click();});
    if(!file)return;
    const data=await withProgress('Opening '+file.name,p=>readFile(file,p.set)),root=new DOMParser().parseFromString(data,'application/xml').documentElement.nodeName;
    if(!['mxfile','mxGraphModel'].includes(root))throw Error('That is not a draw.io diagram file.');
    await restore(data,file.name);
  }
  function quickDialog(title,options){
    const d=document.createElement('dialog'),x=document.createElement('button'),eye=document.createElement('div'),h=document.createElement('h2');
    d.className='clf-ui clf-dialog clf-quick';
    x.type='button';x.className='clf-close';x.textContent='×';x.setAttribute('aria-label','Close');x.onclick=()=>d.close();
    eye.className='clf-eyebrow';eye.textContent='CLF Diagrams';h.textContent=title;d.append(x,eye,h);
    for(const [label,help,run] of options){
      const b=document.createElement('button'),name=document.createElement('strong'),note=document.createElement('span');
      b.type='button';b.className='clf-choice';name.textContent=label;note.textContent=help;b.append(name,note);
      b.onclick=async()=>{
        d.close();
        try{status.textContent='';await run();}catch(err){if(err.name!=='AbortError')status.textContent=err.message;}
      };
      d.append(b);
    }
    d.onclose=()=>d.remove();document.body.append(d);d.showModal();
  }
  const bar=ui.menubar?.container;
  let quickBar;
  if(bar){
    const quick=document.createElement('span');
    quick.className='clf-ui clf-topbar';
    const add=(label,title,run)=>{const b=document.createElement('button');b.type='button';b.className='clf-small';b.textContent=label;b.title=title;b.onclick=run;quick.append(b);return b;};
    add('Present','Present this diagram with its exhibits',()=>startPresentation().catch(err=>{status.textContent=err.message;})).classList.add('clf-primary');
    add('Save as','Save this diagram somewhere',()=>quickDialog('Save as',[
      ['Portable HTML file','Download one HTML file that opens the diagram offline.',()=>htmlSave.click()],
      ['Firm Dropbox','Save to the firm database and keep every earlier version.',()=>dbSave.click()],
      ['Google Drive','Save to your own Google Drive.',()=>showDrivePicker(saveButton)],
      ['View-only link','Share a copy from your Google Drive that anyone with the link can view.',()=>showDrivePicker(shareButton)],
      ['Synced folder on this computer','Save the diagram and a dated version into a Dropbox folder you pick.',()=>syncSave.click()]]));
    add('Load','Open a diagram',()=>quickDialog('Load',[
      ['File on this computer','Open a .drawio file from this computer.',openLocalFile],
      ['Firm Dropbox','Open a diagram and version from the firm database.',()=>dbOpen.click()],
      ['Google Drive','Open a diagram this app saved to your Google Drive.',()=>showDrivePicker(openButton)]]));
    bar.insertBefore(quick,bar.querySelector('.geStatus'));
    quickBar=quick;
  }

  // Recovery copy: unsaved work is kept in this browser only, and offered back if the tab closed before a save.
  const keep=recovery({tab:crypto.randomUUID()});
  let dirty=false,keepTimer;
  afterSave=()=>{dirty=false;clearTimeout(keepTimer);keep?.clear().catch(()=>{});};
  function keepSoon(){
    clearTimeout(keepTimer);
    keepTimer=setTimeout(()=>{
      const file=ui.getCurrentFile();
      if(!keep||viewOnly||!file)return;
      // draw.io clears its own modified flag on open and on its own saves; then there is nothing unsaved to keep.
      if(!dirty||!file.isModified()){dirty=false;keep.clear().catch(()=>{});return;}
      keep.write(file.getTitle()||'Diagram.drawio',xml(),account).catch(()=>{});
    },4000);
  }
  model.addListener(mxEvent.CHANGE,()=>{dirty=true;keepSoon();});
  async function offerRecovery(){
    if(!keep||viewOnly)return;
    const found=await keep.orphans(account);
    if(!found.length)return;
    const when=c=>new Date(c.at).toLocaleString([], {dateStyle:'medium',timeStyle:'short'});
    quickDialog('Recover unsaved work',[
      ...found.slice(0,5).map(c=>[c.name,'Not saved when its tab closed. Last change '+when(c)+'.',async()=>{
        if(!await restore(c.xml,c.name))return;
        await keep.clear(c.tab);
        ui.getCurrentFile().setModified(true);dirty=true;keepSoon();
        status.textContent='Recovered. Save it now to keep it.';
      }]),
      ['Discard '+(found.length>1?'these copies':'this copy'),'Remove the kept work from this browser. This cannot be undone.',async()=>{for(const c of found)await keep.clear(c.tab);}]]);
  }

  // A share link: open the one diagram it names, view only, with no sign-in.
  const shareToken=new URLSearchParams(location.search).get('share');
  const banner=document.createElement('div');
  function setViewOnly(on){
    viewOnly=on;graph.setEnabled(!on);
    for(const el of [aiBox,menu,quickBar])if(el)el.hidden=on;
    banner.hidden=!on;
    if(on&&client.state.on)client.stop();
  }
  async function connectDrive(){
    let state=await drive.status();
    if(!state.configured)throw Error('Google Drive is not set up on this site.');
    if(state.connected)return;
    const popup=window.open('/api/google/login','clf-drive','popup,width=540,height=700');
    await new Promise((resolve,reject)=>{
      const heard=event=>{if(event.origin===location.origin&&event.data?.type==='clf-diagrams-google'){finish();event.data.ok?resolve():reject(Error('Google Drive was not connected.'));}};
      const watch=setInterval(async()=>{if(popup&&!popup.closed)return;finish();(await drive.status()).connected?resolve():reject(new DOMException('Cancelled','AbortError'));},800);
      const finish=()=>{clearInterval(watch);window.removeEventListener('message',heard);};
      window.addEventListener('message',heard);
    });
  }
  async function saveSharedCopy(){
    const name=projectName()+'.drawio';
    await connectDrive();
    const saved=await withProgress('Saving '+name+' to Google Drive',p=>drive.save(name,xml(),null,p.set));
    const address=new URL(location.href);address.searchParams.delete('share');history.replaceState(null,'',address);
    ui.getCurrentFile()?.rename?.(saved.name);
    setViewOnly(false);remember(ui.getCurrentFile(),saved);refreshDrive();
    status.textContent='Saved '+saved.name+' to your Google Drive. You are now working on your own copy.';noteSaved(ui.getCurrentFile(),'Google Drive',saved.name);
  }
  async function downloadCopy(){
    await withProgress('Saving a copy to this computer',async()=>{});
    const href=URL.createObjectURL(new Blob([xml()],{type:'application/xml'})),a=document.createElement('a');
    a.href=href;a.download='Shared diagram.drawio';a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
  }
  banner.className='clf-ui clf-banner';banner.hidden=true;banner.setAttribute('role','status');
  {
    const text=document.createElement('span');text.textContent='Shared diagram · view only';
    const act=(label,run,primary)=>{const b=document.createElement('button');b.type='button';b.className='clf-small'+(primary?' clf-primary':'');b.textContent=label;
      b.onclick=async()=>{try{status.textContent='';await run();}catch(err){if(err.name!=='AbortError')status.textContent=err.message;}};return b;};
    banner.append(text,act('Present',startPresentation,true),act('Save a copy to my Google Drive',saveSharedCopy),act('Save a copy to this computer',downloadCopy));
    document.body.append(banner);
  }
  if(shareToken){
    setViewOnly(true);
    banner.firstChild.textContent='Opening shared diagram…';
    withProgress('Opening shared diagram',p=>drive.openShared(shareToken,p.set)).then(data=>{
      if(!['mxfile','mxGraphModel'].includes(new DOMParser().parseFromString(data,'application/xml').documentElement.nodeName))throw Error('The shared file is not a diagram.');
      ui.fileLoaded(new LocalFile(ui,data,'Shared diagram.drawio'));
      graph.setEnabled(false);
      banner.firstChild.textContent='Shared diagram · view only';
      // If the visitor opens or starts another diagram from the menus, that one is their own: leave view-only.
      const shared=ui.getCurrentFile();
      ui.editor.addListener('fileLoaded',()=>{
        if(!viewOnly||ui.getCurrentFile()===shared)return;
        const address=new URL(location.href);address.searchParams.delete('share');history.replaceState(null,'',address);
        setViewOnly(false);
      });
    }).catch(err=>{
      // Nothing opened: say why, and let the visitor carry on in an empty diagram of their own.
      const address=new URL(location.href);address.searchParams.delete('share');history.replaceState(null,'',address);
      setViewOnly(false);banner.hidden=false;banner.firstChild.textContent=err.message;
      for(const b of banner.querySelectorAll('button'))b.hidden=true;
      const close=document.createElement('button');close.type='button';close.className='clf-small';close.textContent='Close';close.onclick=()=>{banner.hidden=true;};banner.append(close);
    });
  }else refreshDrive().finally(()=>offerRecovery().catch(()=>{}));
  // Messages normally show inside the Workspace dialog. When it is closed, show them as a toast instead.
  const toast=document.createElement('div');let toastTimer;
  toast.className='clf-ui clf-toast';toast.setAttribute('role','status');toast.hidden=true;document.body.append(toast);
  new MutationObserver(()=>{
    if(dialog.open||!status.textContent)return;
    toast.textContent=status.textContent;toast.hidden=false;
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true;},5000);
  }).observe(status,{childList:true,characterData:true,subtree:true});
  // A click on the dimmed area outside one of our dialogs closes it, the same as its close button.
  // Both the press and the release must be outside, so dragging a text selection out of a dialog does not close it.
  let pressedOutside=null;
  const outside=(d,e)=>{const r=d.getBoundingClientRect();return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;};
  const ours=e=>e.target instanceof HTMLDialogElement&&e.target.open&&e.target.matches('.clf-dialog,.exhibit-dialog')&&outside(e.target,e)?e.target:null;
  document.addEventListener('pointerdown',e=>{pressedOutside=ours(e);},true);
  document.addEventListener('click',e=>{const d=ours(e);if(d&&d===pressedOutside)d.close();pressedOutside=null;},true);
}
