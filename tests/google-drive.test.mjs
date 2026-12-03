import test from 'node:test';
import assert from 'node:assert/strict';
import {handleGoogle, makeShareToken, seal} from '../cloudflare/google.ts';
import {driveClient, sharedFileId} from '../src/main/webapp/js/clf-drive.mjs';
import {offerable, expired} from '../src/main/webapp/js/clf-recovery.mjs';

const base='https://diagram.example';
const env={GOOGLE_OAUTH_CLIENT_ID:'example-client',GOOGLE_OAUTH_CLIENT_SECRET:'example-secret',GOOGLE_TOKEN_SECRET:'example-cookie-secret',GOOGLE_SHARE_SECRET:'example-share-secret'};
const route=(name,options={},google,config=env)=>handleGoogle(new Request(base+'/api/google/'+name,options),config,google);
const idToken=email=>'x.'+Buffer.from(JSON.stringify({email})).toString('base64url')+'.y';
const FILE='abcDEF123_-xyz';

test('status, per-site callback, state check, sealed browser cookie and disconnect',async()=>{
  assert.equal((await (await route('status',{},undefined,{})).json()).configured,false);
  const login=await route('login');
  const target=new URL(login.headers.get('location'));
  assert.equal(target.searchParams.get('redirect_uri'),base+'/api/google/callback');
  assert.equal(target.searchParams.get('scope'),'https://www.googleapis.com/auth/drive.file openid email');
  assert.equal((await route('callback?state=wrong',{},()=>assert.fail())).status,400);
  const state=target.searchParams.get('state');
  const callback=await route('callback?code=test&state='+state,{headers:{Cookie:'clf-diagrams_google_state='+state}},async()=>Response.json({refresh_token:'sample-refresh',id_token:idToken('person@example.com')}));
  const cookie=callback.headers.getSetCookie().find(v=>v.startsWith('clf-diagrams_google='));
  assert.match(cookie,/HttpOnly/);assert.match(cookie,/Max-Age=31536000/);
  assert.ok(!cookie.includes('sample-refresh'));assert.ok(!cookie.includes('person'));
  const headers={Cookie:cookie.split(';')[0],Origin:base};
  const status=await (await route('status',{headers})).json();
  assert.equal(status.connected,true);assert.equal(status.email,'person@example.com');assert.equal(status.sharing,true);
  assert.equal((await route('token',{headers})).status,405);
  assert.equal((await route('token',{method:'POST',headers:{...headers,Origin:'https://other.example'}})).status,403);
  let sent;
  const token=await (await route('token',{method:'POST',headers},async(_,o)=>{sent=o.body.get('refresh_token');return Response.json({access_token:'short'});})).json();
  assert.equal(sent,'sample-refresh');assert.equal(token.accessToken,'short');assert.equal(token.email,'person@example.com');
  const revoked=await route('logout',{headers,method:'POST'},async()=>new Response(''));
  assert.match(revoked.headers.get('set-cookie'),/Max-Age=0/);
});

test('a cookie sealed before the email was kept still connects',async()=>{
  const headers={Cookie:'clf-diagrams_google='+await seal(env.GOOGLE_TOKEN_SECRET,'old-refresh'),Origin:base};
  let sent;
  const reply=await route('token',{method:'POST',headers},async(_,o)=>{sent=o.body.get('refresh_token');return Response.json({access_token:'short'});});
  assert.equal(reply.status,200);assert.equal(sent,'old-refresh');
});

test('only a signed-in browser on this site gets a share link signed',async()=>{
  const ask=(headers,id=FILE,config=env)=>route('share-token',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({id})},()=>assert.fail('no outside call'),config);
  const signedIn={Cookie:'clf-diagrams_google='+await seal(env.GOOGLE_TOKEN_SECRET,JSON.stringify({r:'refresh',e:''})),Origin:base};
  assert.equal((await ask({Origin:base})).status,401);
  assert.equal((await ask({Cookie:'clf-diagrams_google=forged.forged',Origin:base})).status,401);
  assert.equal((await ask({...signedIn,Origin:'https://other.example'})).status,403);
  assert.equal((await route('share-token',{headers:signedIn})).status,405);
  assert.equal((await ask(signedIn,'../etc')).status,400);
  assert.equal((await ask(signedIn,FILE,{...env,GOOGLE_SHARE_SECRET:''})).status,503);
  const made=await (await ask(signedIn)).json();
  assert.match(made.token,/^S1\.[\w-]+\.[\w-]+$/);assert.equal(sharedFileId(made.token),FILE);
  assert.ok(!made.token.includes('example-share-secret'));
});

test('a link visitor reads only the file a valid link names, by GET, and nothing else',async()=>{
  const calls=[];
  const google=async url=>{calls.push(String(url));return new Response('<mxfile/>',{headers:{'content-type':'application/octet-stream'}});};
  const read=(id,token,options={},fetcher=google,config=env)=>route('shared/'+id,{headers:token?{'x-clf-share':token}:{},...options},fetcher,config);
  const good=(await makeShareToken(env.GOOGLE_SHARE_SECRET,FILE)).token;
  const refused=[
    await read(FILE,''),
    await read(FILE,good.slice(0,-2)+'xx'),
    await read(FILE,(await makeShareToken('another-secret',FILE)).token),
    await read(FILE,(await makeShareToken(env.GOOGLE_SHARE_SECRET,FILE,Date.now()-400*86400000)).token),
    await read('otherFILE12345',good),
    await read(FILE,good,{},google,{...env,GOOGLE_SHARE_SECRET:''}),
  ];
  for(const r of refused)assert.equal(r.status,403);
  assert.equal(new Set(await Promise.all(refused.map(r=>r.text()))).size,1);
  assert.equal((await read(FILE,good,{method:'POST',headers:{'x-clf-share':good,Origin:base}})).status,405);
  assert.equal(calls.length,0,'nothing was fetched for a refused request');
  const ok=await read(FILE,good);
  assert.equal(ok.status,200);assert.equal(await ok.text(),'<mxfile/>');assert.equal(ok.headers.get('cache-control'),'no-store');
  assert.equal(calls.length,1);assert.ok(calls[0].includes(FILE));
  // A sign-in page instead of a file means the copy is no longer shared.
  assert.equal((await read(FILE,good,{},async()=>new Response('<html>',{headers:{'content-type':'text/html; charset=utf-8'}}))).status,404);
  assert.equal((await read(FILE,good,{},async()=>new Response('x',{headers:{'content-length':String(300*1024*1024)}}))).status,413);
  // The link opens nothing else: the visitor has no cookie, so the signed-in routes still refuse.
  assert.equal((await route('token',{method:'POST',headers:{Origin:base,'x-clf-share':good}})).status,401);
  assert.equal((await route('share-token',{method:'POST',headers:{Origin:base,'x-clf-share':good},body:'{}'})).status,401);
});

// A stand-in for Drive: records each request and accepts resumable uploads.
function fakeDrive({deleted=false,existingFolders=false}={}){
  const log=[];let made=0;
  const request=async(url,options={})=>{
    url=String(url);
    const entry={url,method:options.method||'GET',headers:options.headers||{},body:options.body};log.push(entry);
    if(url==='/api/google/token')return Response.json({accessToken:'sample'});
    if(url==='/api/google/share-token')return Response.json({token:'S1.p.s',expiresAt:'2027-01-01T00:00:00.000Z'});
    if(url.includes('fields=trashed'))return Response.json({trashed:deleted});
    if(url.startsWith('https://upload.example/')){
      const [,from,to,total]=/bytes (\d+)-(\d+)\/(\d+)/.exec(entry.headers['Content-Range']).map(Number);
      entry.text=await entry.body.text();
      return to+1<total?new Response(null,{status:308,headers:{Range:'bytes=0-'+to}}):Response.json({id:'file',name:'Example.drawio'});
    }
    if(url.includes('uploadType=resumable'))return new Response(null,{headers:{Location:'https://upload.example/'+(++made)}});
    if(url.includes('/permissions'))return Response.json({id:'anyoneWithLink'});
    if(entry.method==='GET'&&url.includes('mimeType'))return Response.json({files:existingFolders?[{id:'found-folder'}]:[]});
    if(entry.method==='POST')return Response.json({id:'new-folder-'+(++made)});
    return Response.json({});
  };
  return {log,request,starts:()=>log.filter(e=>e.url.includes('uploadType=resumable')),pieces:()=>log.filter(e=>e.url.startsWith('https://upload.example/'))};
}

test('Drive saves go up in pieces, pin revisions, update by ID and replace a deleted file',async()=>{
  const fake=fakeDrive();
  const drive=driveClient(fake.request,{piece:4});
  await drive.save('Example.drawio','<one/>');
  await drive.save('Example.drawio','<two/>-and-more','file');
  assert.deepEqual(fake.starts().map(e=>e.method),['POST','PATCH']);
  assert.match(fake.starts()[1].url,/files\/file\?/);
  assert.ok(fake.starts().every(e=>e.url.includes('keepRevisionForever=true')));
  assert.equal(fake.starts()[1].headers['X-Upload-Content-Length'],'15');
  const second=fake.pieces().filter(e=>e.url===fake.pieces().at(-1).url);
  assert.deepEqual(second.map(e=>e.headers['Content-Range']),['bytes 0-3/15','bytes 4-7/15','bytes 8-11/15','bytes 12-14/15']);
  assert.equal(second.map(e=>e.text).join(''),'<two/>-and-more');
  assert.ok(fake.pieces().every(e=>!e.headers.Authorization),'the upload address carries its own authority');
  // A new file goes into the app folder, made once; an update does not move the file.
  assert.deepEqual(JSON.parse(fake.starts()[0].body).appProperties,{clfDiagram:'1'});
  assert.equal(JSON.parse(fake.starts()[0].body).parents.length,1);
  assert.equal(JSON.parse(fake.starts()[1].body).parents,undefined);
  const gone=fakeDrive({deleted:true});
  await driveClient(gone.request).save('Example.drawio','<three/>','file');
  assert.deepEqual(gone.starts().map(e=>e.method),['POST']);
});

test('authorization failures never create another file',async()=>{
  const drive=driveClient(async url=>url==='/api/google/token'?Response.json({accessToken:'sample'}):new Response(null,{status:403}));
  await assert.rejects(drive.save('Example.drawio','<one/>','file'),/verify/);
});

test('sharing puts an unlisted copy in Shared, opens it to link readers and asks for a signed link',async()=>{
  const fake=fakeDrive({existingFolders:true});
  const made=await driveClient(fake.request).share('Example.drawio','<one/>');
  const meta=JSON.parse(fake.starts()[0].body);
  assert.deepEqual(meta.appProperties,{clfShared:'1'});assert.deepEqual(meta.parents,['found-folder']);
  const permission=fake.log.find(e=>e.url.includes('/permissions'));
  assert.deepEqual(JSON.parse(permission.body),{role:'reader',type:'anyone'});
  const asked=fake.log.find(e=>e.url==='/api/google/share-token');
  assert.deepEqual(JSON.parse(asked.body),{id:'file'});
  assert.ok(fake.log.indexOf(permission)<fake.log.indexOf(asked));
  assert.equal(made.token,'S1.p.s');
});

test('a share link is read through the site with the token in a header, not the address',async()=>{
  const token=(await makeShareToken('s',FILE)).token;
  let seen;
  const text=await driveClient(async(url,options)=>{seen={url,options};return new Response('<mxfile/>');}).openShared(token);
  assert.equal(text,'<mxfile/>');assert.equal(seen.url,'/api/google/shared/'+FILE);assert.equal(seen.options.headers['x-clf-share'],token);
  await assert.rejects(driveClient(()=>assert.fail()).openShared('not-a-token'),/not complete/);
});

test('a recovery copy is offered only when its tab is gone, it is recent, and the account matches',()=>{
  const now=Date.now(),day=86400000;
  const copies=[
    {tab:'closed-mine',account:'a@example.com',at:now-day},
    {tab:'still-open',account:'a@example.com',at:now-1000},
    {tab:'other-account',account:'b@example.com',at:now-day},
    {tab:'signed-out',account:'',at:now-day},
    {tab:'too-old',account:'a@example.com',at:now-15*day},
  ];
  assert.deepEqual(offerable(copies,{now,liveTabs:['still-open'],account:'a@example.com'}).map(c=>c.tab),['closed-mine']);
  assert.deepEqual(offerable(copies,{now,liveTabs:[],account:''}).map(c=>c.tab),['signed-out']);
  assert.deepEqual(expired(copies,now).map(c=>c.tab),['too-old']);
});
