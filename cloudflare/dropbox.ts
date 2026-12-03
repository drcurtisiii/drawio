const folder='/APPS DATABASE/CLF DIAGRAMS';
const reply=(status,data)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function dropbox(request,env){
  if(!env.DIAGRAM_ACCESS_KEY || !env.DROPBOX_REFRESH_TOKEN)return reply(503,{error:'Dropbox configuration is incomplete.'});
  // One answer for every refusal: wrong method, wrong or missing Origin, wrong or missing key. Nothing is read or written before this line passes.
  if(request.method!=='POST' || request.headers.get('Origin')!==new URL(request.url).origin || request.headers.get('Authorization')!=='Bearer '+env.DIAGRAM_ACCESS_KEY)return reply(401,{error:'Enter your diagram workspace key.'});
  const action=new URL(request.url).pathname.split('/').pop();
  if(!['save','list','versions','open'].includes(action))return reply(404,{error:'Unknown action'});
  const input=await request.json(), name=String(input.name||'');
  if(action!=='list' && (!/^[\p{L}\p{N} _()-]{1,100}$/u.test(name)||name.trim()!==name))return reply(400,{error:'Use 1–100 letters, numbers, spaces, underscores, parentheses or hyphens.'});
  const path=folder+'/'+name+'.drawio';
  const auth=await fetch('https://api.dropboxapi.com/oauth2/token',{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',refresh_token:env.DROPBOX_REFRESH_TOKEN,client_id:env.DROPBOX_APP_KEY,client_secret:env.DROPBOX_APP_SECRET})});
  if(!auth.ok)return reply(502,{error:'Dropbox authorization failed.'});
  const h={Authorization:'Bearer '+(await auth.json()).access_token};
  if(env.DROPBOX_PATH_ROOT)h['Dropbox-API-Path-Root']=env.DROPBOX_PATH_ROOT;
  const rpc=(route,args)=>fetch('https://api.dropboxapi.com/2/files/'+route,{method:'POST',headers:{...h,'Content-Type':'application/json'},body:JSON.stringify(args)});
  if(action==='list'){
    let r=await rpc('list_folder',{path:folder}),items=[];
    while(r.ok){const p=await r.json();items.push(...p.entries.filter(e=>e['.tag']==='file'&&e.name.endsWith('.drawio')).map(e=>({name:e.name.slice(0,-7),rev:e.rev})));if(!p.has_more)return reply(200,{items});r=await rpc('list_folder/continue',{cursor:p.cursor});}
    return reply(502,{error:'Could not list the diagram folder.'});
  }
  if(action==='versions'){
    const r=await rpc('list_revisions',{path,limit:100});if(!r.ok)return reply(502,{error:'Could not list versions.'});
    return reply(200,{items:(await r.json()).entries.map(e=>({rev:e.rev,date:e.server_modified}))});
  }
  const ascii=obj=>JSON.stringify(obj).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  if(action==='open'){
    const r=await fetch('https://content.dropboxapi.com/2/files/download',{method:'POST',headers:{...h,'Dropbox-API-Arg':ascii({path,rev:input.rev})}});
    if(!r.ok)return reply(409,{error:'That version is unavailable.'});
    return reply(200,{xml:await r.text(),rev:JSON.parse(r.headers.get('Dropbox-API-Result')).rev});
  }
  if(typeof input.xml!=='string'||input.xml.length>8*1024*1024)return reply(400,{error:'Invalid diagram size.'});
  const r=await fetch('https://content.dropboxapi.com/2/files/upload',{method:'POST',headers:{...h,'Content-Type':'application/octet-stream','Dropbox-API-Arg':ascii({path,mode:input.rev?{'.tag':'update',update:input.rev}:'add',autorename:false,strict_conflict:true})},body:new TextEncoder().encode(input.xml)});
  if(!r.ok)return reply(r.status===409?409:502,{error:r.status===409?'A newer version or a file with that name exists. Open it or save under another name.':'Dropbox save failed.'});
  return reply(200,{rev:(await r.json()).rev});
}
