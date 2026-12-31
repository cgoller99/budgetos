import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const h=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
const source=h.slice(h.indexOf('async function speak(answer)'),h.indexOf('\nmic.onclick='));
function setup(){
  let resolve,reject,interrupt,monitors=0,stops=0,aborted=0,played=0,recognized=0,device=0,resumed=0;
  const player={src:'',pause(){},play(){played++;return Promise.resolve()}};
  const ctx={session:1,current:()=>true,player,say(){},phase:{},quiet:0,playWatch:0,liveRequest:null,clearTimeout(){},setTimeout(){return 1},stopBarge(){stops++},beginBarge(id,fn){monitors++;interrupt=fn},listen(){recognized++},resumeVoice(){resumed++},window:{speechSynthesis:{cancel(){},getVoices(){return [{name:'George',lang:'en-GB'}]},speak(){device++}}},SpeechSynthesisUtterance:class{},URL:{createObjectURL(){return 'blob:synthetic'},revokeObjectURL(){}},api(){assert.equal(monitors,1);ctx.liveRequest={abort(){aborted++;reject(Error('aborted'))}};return new Promise((a,b)=>{resolve=a;reject=b})}};
  ctx.reply={};ctx.el=(tag,label,parent,onclick)=>ctx.retry={onclick,remove(){this.removed=true}};
  vm.createContext(ctx);vm.runInContext(source,ctx);
  return {ctx,player,speak:()=>ctx.speak('test answer'),interrupt:()=>interrupt(),resolve:x=>resolve(x),reject:()=>reject(Error('no audio')),counts:()=>({monitors,stops,aborted,played,recognized,device,resumed})};
}
test('speech during synthesis aborts the exact pending request; no stale playback or fallback',async()=>{
 const h=setup(),p=h.speak();h.interrupt();h.interrupt();await p;assert.equal(h.counts().aborted,1);assert.equal(h.counts().recognized,1);assert.equal(h.counts().played,0);assert.equal(h.counts().device,0);
});
test('neural playback retains original monitor and interrupts promptly',async()=>{
 const h=setup(),p=h.speak();h.resolve({type:'audio/wav',size:100});await p;assert.equal(h.counts().monitors,1);assert.equal(h.counts().played,1);h.interrupt();assert.equal(h.counts().recognized,1);
});
test('fallback keeps the same monitor and resumes once when audio ends',async()=>{
 const h=setup(),p=h.speak();h.reject();await p;assert.equal(h.counts().monitors,1);assert.equal(h.counts().device,1);h.interrupt();assert.equal(h.counts().recognized,1);assert.equal(h.counts().resumed,0);
});
test('natural end releases monitor and resumes once',async()=>{
 const h=setup(),p=h.speak();h.resolve({type:'audio/wav',size:100});await p;h.player.onended();h.player.onended();assert.equal(h.counts().resumed,1);assert.equal(h.counts().stops,1);
});
test('blocked autoplay reuses buffered voice on tap and ignores stale taps',async()=>{
 for(const cancel of [true,false]){
 const h=setup();let attempts=0;
 h.player.play=async()=>{if(++attempts===1)throw Object.assign(Error(),{name:'NotAllowedError'})};
 const p=h.speak();h.resolve({type:'audio/mpeg',size:120});await p;
 if(cancel)h.interrupt();
 await h.ctx.retry.onclick();
 assert.equal(attempts,cancel?1:2);assert.equal(h.counts().device,0);assert.ok(h.ctx.retry.removed);
 }
});
