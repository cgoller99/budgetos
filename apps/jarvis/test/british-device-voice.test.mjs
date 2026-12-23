import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const glass=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
const legacy=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const builds=[glass,legacy];
const make=source=>{
 const start=source.indexOf('function selectBritishVoice(');
 const after=source.indexOf('function waitBritishVoice(',start);
 const end=Math.min(...[source.indexOf('\nasync function speak(',after),source.indexOf('\nfunction nowClock(',after)].filter(n=>n>=0));
 assert(start>=0 && end>start);
 return vm.runInNewContext(source.slice(start,end)+'\n({selectBritishVoice,waitBritishVoice})',{setTimeout,clearTimeout,Promise});
};
const voice=(name,lang='en-GB',localService=true)=>({name,lang,localService});
for(const [index,source] of builds.entries()){
 test('British device voice ranking on surface '+index,()=>{
  const {selectBritishVoice}=make(source);
  const google=voice('Google UK English Male','en-GB',false);
  const george=voice('Microsoft George - English (United Kingdom)');
  const daniel=voice('Daniel','en_GB');
  const ryan=voice('Microsoft Ryan Online (Natural) - English (United Kingdom)','en-GB',false);
  assert.equal(selectBritishVoice([google,ryan,daniel,george]),george);
  assert.equal(selectBritishVoice([google,daniel]),daniel);
  assert.equal(selectBritishVoice([google,voice('Samantha','en-US')]),null);
  assert.equal(selectBritishVoice([voice('Ryan','en-US'),ryan]),ryan);
 });
 test('delayed device voice discovery on surface '+index,async()=>{
  const {waitBritishVoice}=make(source);
  let voices=[],fn,removed=false;
  const synth={getVoices:()=>voices,addEventListener:(n,f)=>{assert.equal(n,'voiceschanged');fn=f;},removeEventListener:(n,f)=>{assert.equal(f,fn);removed=true;}};
  const pending=waitBritishVoice(synth);
  voices=[voice('Microsoft George')];fn();
  assert.equal((await pending).name,'Microsoft George');
  assert.equal(removed,true);
 });
}
test('both speech surfaces prefer the device before requesting neural audio',()=>{
 assert.match(glass,/const preferred=await waitBritishVoice[\s\S]*?if\(preferred\)\{fallback\(preferred\);return\}[\s\S]*?api\('speech\/synthesize'/);
 assert.match(legacy,/const preferredVoice = await waitBritishVoice[\s\S]*?if \(!preferredVoice && state.services\?\.speech\?\.neural\)/);
 assert.match(glass,/u\.voice=gb/);
 assert.match(legacy,/item\.voice = british/);
});
