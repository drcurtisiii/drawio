import test from 'node:test';
import assert from 'node:assert/strict';
import {handleGoogle} from '../cloudflare/google.ts';
import {driveClient} from '../src/main/webapp/js/clf-drive.mjs';

const base='https://diagram.example';
const env={GOOGLE_OAUTH_CLIENT_ID:'example-client',GOOGLE_OAUTH_CLIENT_SECRET:'example-secret',GOOGLE_TOKEN_SECRET:'example-cookie-secret'};
const route=(name,options={},google,config=env)=>handleGoogle(new Request(base+'/api/google/'+name,options),config,google);

test('status, per-site callback, state check, sealed browser cookie and disconnect',async()=>{
  assert.equal((await (await route('status',{},undefined,{})).json()).configured,false);
  const login=await route('login');
  const target=new URL(login.headers.get('location'));
  assert.equal(target.searchParams.get('redirect_uri'),base+'/api/google/callback');
  assert.equal(target.searchParams.get('scope'),'https://www.googleapis.com/auth/drive.file');
  assert.equal((await route('callback?state=wrong',{},()=>assert.fail())).status,400);
  const state=target.searchParams.get('state');
  const callback=await route('callback?code=test&state='+state,{headers:{Cookie:'clf-diagrams_google_state='+state}},async()=>Response.json({refresh_token:'sample-refresh'}));
  const cookie=callback.headers.getSetCookie().find(v=>v.startsWith('clf-diagrams_google='));
  assert.match(cookie,/HttpOnly/);assert.ok(!cookie.includes('sample-refresh'));
  const headers={Cookie:cookie.split(';')[0],Origin:base};
  assert.equal((await (await route('status',{headers})).json()).connected,true);
  assert.equal((await route('token',{headers})).status,405);
  assert.equal((await route('token',{method:'POST',headers:{...headers,Origin:'https://other.example'}})).status,403);
  const revoked=await route('logout',{headers,method:'POST'},async()=>new Response(''));
  assert.match(revoked.headers.get('set-cookie'),/Max-Age=0/);
});

test('Drive whole-file writes pin revisions, update by ID and replace a deleted file',async()=>{
  const writes=[];
  let deleted=false;
  const drive=driveClient(async(url,options)=>{
    if(url==='/api/google/token')return Response.json({accessToken:'sample'});
    if(url.includes('fields=trashed'))return Response.json({trashed:deleted});
    writes.push({url,method:options.method,text:await options.body.text()});
    return Response.json({id:'file',name:'Example.drawio'});
  });
  await drive.save('Example.drawio','<one/>');
  await drive.save('Example.drawio','<two/>','file');
  deleted=true;
  await drive.save('Example.drawio','<three/>','file');
  assert.deepEqual(writes.map(w=>w.method),['POST','PATCH','POST']);
  assert.match(writes[1].url,/files\/file\?/);
  assert.ok(writes.every(w=>w.url.includes('keepRevisionForever=true')));
  assert.match(writes[1].text,/<two\/>/);
});

test('authorization failures never create another file',async()=>{
  const drive=driveClient(async url=>url==='/api/google/token'?Response.json({accessToken:'sample'}):new Response(null,{status:403}));
  await assert.rejects(drive.save('Example.drawio','<one/>','file'),/verify/);
});
