import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

const inputFiles = {
  history:['simulation-breadth.json','simulation-consistency.json','simulation-results.json','simulation-ai-compare.json'],
  forward:['forward-breadth.json','breadth-roster.json'],
};
function fixture(asset,reason){
  const code=String.raw`
    const fs=require('node:fs'),{syncBuiltinESMExports}=require('node:module');
    const {tmpdir}=require('node:os'),{join}=require('node:path');
    const [asset,reason]=process.argv.slice(1), home=fs.mkdtempSync(join(tmpdir(),'jarvis-artifact-regression-'));
    try {
      const original=fs.readFileSync,stat=fs.statSync;
      const matches=f=>f instanceof URL&&f.pathname.endsWith('/'+asset);
      function fault(){
        if(reason==='invalid_json')return '{"redacted fixture';
        const e=Error('secret path or failure detail');e.code=reason==='missing'?'ENOENT':'EACCES';throw e;
      }
      fs.readFileSync=(f,...rest)=>matches(f)?fault():original(f,...rest);
      fs.statSync=(f,...rest)=>matches(f)&&reason==='missing'?fault():stat(f,...rest);
      syncBuiltinESMExports();
      const tradingDir=join(home,'trading'), ledger=join(tradingDir,'trading-state.json');
      fs.mkdirSync(tradingDir);
      const saved='{"portfolio":{"cash":749}}';
      fs.writeFileSync(ledger,saved);
      const warnings=[];
      console.warn=(...args)=>warnings.push(args);
      (async()=>{
        const {createApp}=await import('./apps/jarvis/lib/app.mjs');
        const {mountJarvis}=await import('./apps/jarvis/lib/mount.mjs');
        const app=createApp({dataDir:home,tradingDir,env:{},fetchImpl:()=>{throw Error('network must not run')}});
        const request=()=>new Request('http://local/jarvis/api/trading/state');
        const denied=await mountJarvis(request(),app);
        const res=await mountJarvis(request(),app,'/jarvis',{buxme:'required',userId:'synthetic-owner'});
        const body=await res.json();
        console.log(JSON.stringify({denied:denied.status,status:res.status,body,warnings,unchanged:fs.readFileSync(ledger,'utf8')===saved}));
      })().finally(()=>fs.rmSync(home,{recursive:true,force:true}));
    } catch(e){fs.rmSync(home,{recursive:true,force:true});throw e;}
  `;
  const res=spawnSync(process.execPath,['-e',code,asset,reason],{timeout:5000,encoding:'utf8',maxBuffer:4000000});
  assert.equal(res.status,0,res.stderr||String(res.error));
  return JSON.parse(res.stdout);
}
for(const [section,assets] of Object.entries(inputFiles)){
  for(const asset of assets){
    test('invalid JSON in '+asset+' leaves other dashboard section and ledger available',()=>{
      const {denied,status,body,warnings,unchanged}=fixture(asset,'invalid_json');
      assert.equal(denied,401);
      assert.equal(status,200);
      assert.equal(body.portfolio.cash,749);
      assert.equal(body.realMoneyEnabled,false);
      assert.equal(unchanged,true);
      const diagnostic={section,asset,reason:'invalid_json'};
      assert.deepEqual(body.unavailableSections,[diagnostic]);
      assert.deepEqual(warnings,[['Trading dashboard section unavailable',diagnostic]]);
      assert.equal(body[section==='history'?'history':'breadthForward'],null);
      assert.ok(section==='history'?body.breadthForward.books.length:body.history.portfolios.length);
      assert.doesNotMatch(JSON.stringify({body,warnings}),/redacted fixture|secret path/);
    });
  }
}
for(const [asset,section,reason] of [
  ['simulation-results.json','history','missing'],['breadth-roster.json','forward','unreadable'],
]){
  test(reason+' '+asset+' is labeled safely',()=>{
    const {status,body,unchanged}=fixture(asset,reason);
    assert.equal(status,200);
    assert.equal(unchanged,true);
    assert.deepEqual(body.unavailableSections,[{section,asset,reason}]);
    assert.doesNotMatch(JSON.stringify(body),/secret path/);
  });
}
