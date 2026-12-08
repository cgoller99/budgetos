import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createApp} from '../lib/app.mjs';

test('invalid paper JSON fails closed without erasing it or exposing parser details',async()=>{
  const home=await mkdtemp(join(tmpdir(),'jarvis-trading-state-invalid-'));
  try {
    const tradingDir=join(home,'trading'), file=join(tradingDir,'trading-state.json');
    await mkdir(tradingDir);
    const original='{"portfolio":{"privateSyntheticMarker":"never echoed"';
    await writeFile(file,original);
    const app=createApp({dataDir:home,tradingDir,env:{},fetchImpl:()=>assert.fail('unexpected network')});
    const req=()=>new Request('http://local/api/trading/state');
    assert.equal((await app.handle(req())).status,401);
    const access={buxme:'required',userId:'fixture-owner'};
    const response=await app.handle(req(),access);
    assert.equal(response.status,503);
    assert.deepEqual(await response.json(),{
      error:'Saved paper trading state could not be read. No records were changed.',
      code:'paper_state_invalid',
    });
    assert.equal(await readFile(file,'utf8'),original);
    const chat=await app.handle(new Request('http://local/api/chat'),access);
    assert.equal(chat.status,200);
    await writeFile(file,JSON.stringify({portfolio:{cash:750}}));
    const restored=await app.handle(req(),access);
    assert.equal(restored.status,200);
    const state=await restored.json();
    assert.equal(state.realMoneyEnabled,false);
    assert.equal(state.portfolio.cash,750);
  } finally {await rm(home,{recursive:true,force:true});}
});

import vm from 'node:vm';
test('trading view issues initial and manual GET only, retaining last successful snapshot',async()=>{
  let calls=0, timers=0;
  const node=()=>({nodeType:1,append(){},setAttribute(){},addEventListener(){},replaceChildren(){}});
  const document={getElementById:node,createElement:node,createTextNode:node};
  const sandbox=vm.createContext({
    document,window:{scrollY:0},requestAnimationFrame(){},setInterval(){timers++;},
    fetch:async(url,options)=>{
      assert.equal(url,'/jarvis/api/trading/state');
      assert.equal(options.method,'GET');
      calls++;
      return calls===1
        ? new Response(JSON.stringify({portfolio:{cash:750}}))
        : new Response(JSON.stringify({error:'Saved paper trading state could not be read.'}),{status:503});
    },
  });
  vm.runInContext(await readFile(new URL('../public/trading.js',import.meta.url),'utf8'),sandbox);
  await new Promise(setImmediate);
  assert.equal(calls,1);
  assert.equal(timers,0);
  assert.equal(vm.runInContext('state.data.portfolio.cash',sandbox),750);
  await vm.runInContext('Promise.all([refresh(),refresh()])',sandbox);
  assert.equal(calls,2);
  assert.equal(vm.runInContext('state.data.portfolio.cash',sandbox),750);
  assert.match(vm.runInContext('state.error',sandbox),/last loaded snapshot/);
});
