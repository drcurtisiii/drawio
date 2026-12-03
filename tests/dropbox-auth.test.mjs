import test from 'node:test';
import assert from 'node:assert/strict';
import {dropbox} from '../cloudflare/dropbox.ts';

// Step 0 of MIGRATE_SAVES_TO_GOOGLEDRIVE: no caller without the workspace key reaches Dropbox, on any route.
const base='https://diagram.example';
const env={DIAGRAM_ACCESS_KEY:'example-key',DROPBOX_REFRESH_TOKEN:'example-refresh',DROPBOX_APP_KEY:'k',DROPBOX_APP_SECRET:'s'};
const body=JSON.stringify({name:'Probe',xml:'<mxfile/>'});
const callers={
  'no Origin and no key':{method:'POST',body},
  'site Origin and no key':{method:'POST',body,headers:{Origin:base}},
  'site Origin and wrong key':{method:'POST',body,headers:{Origin:base,Authorization:'Bearer wrong'}},
  'right key but no Origin':{method:'POST',body,headers:{Authorization:'Bearer example-key'}},
  'right key from another site':{method:'POST',body,headers:{Origin:'https://elsewhere.example',Authorization:'Bearer example-key'}},
  'GET with the right key':{method:'GET',headers:{Origin:base,Authorization:'Bearer example-key'}},
};

for(const action of ['save','list','versions','open']){
  test(action+' refuses every caller without proof, with one answer, and never calls Dropbox',async()=>{
    const real=globalThis.fetch;let calls=0;
    globalThis.fetch=async()=>{calls++;throw Error('Dropbox must not be called');};
    try{
      const answers=new Set();
      for(const [who,options] of Object.entries(callers)){
        const response=await dropbox(new Request(base+'/api/dropbox/'+action,options),env);
        assert.equal(response.status,401,who);
        answers.add(await response.text());
      }
      assert.equal(answers.size,1,'every refusal reads the same');
      assert.equal(calls,0);
    }finally{globalThis.fetch=real;}
  });
}

test('the right key from the site is let through to Dropbox',async()=>{
  const real=globalThis.fetch;let calls=0;
  globalThis.fetch=async()=>{calls++;return new Response('{}',{status:500});};
  try{
    const response=await dropbox(new Request(base+'/api/dropbox/list',{method:'POST',body:'{}',headers:{Origin:base,Authorization:'Bearer example-key'}}),env);
    assert.equal(response.status,502);
    assert.equal(calls,1);
  }finally{globalThis.fetch=real;}
});
