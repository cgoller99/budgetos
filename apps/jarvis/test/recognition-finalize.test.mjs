import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const html=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
const listen=html.slice(html.indexOf('function listen(id){'),html.indexOf('\nasync function speak(answer)'));
function harness(){
 const timers=new Map(),calls=[],messages=[];
 let ix=0,rec,active=true;
 class Recognition {
  constructor(){rec=this;}
  start(){this.onstart?.();}
  stop(){this.stopped=(this.stopped||0)+1;}
  abort(){this.aborted=true;}
  result(words,final=false){this.onresult({results:[Object.assign([{transcript:words}],{isFinal:final})]});}
 }
 const ctx={window:{SpeechRecognition:Recognition},current:()=>active,record:null,guard:null,closing:null,quiet:0,phase:{textContent:''},ask:{value:''},stopVoice(){active=false;},say(m){messages.push(m);},resumeVoice(){},voiceHelp(m){messages.push(m);},chat(voice){calls.push([voice,ctx.ask.value]);return Promise.resolve();},setTimeout(fn,delay){timers.set(++ix,{fn,delay});return ix;},clearTimeout(id){timers.delete(id);}};
 vm.createContext(ctx);vm.runInContext(listen+'\nlisten(1);',ctx);
 function tick(ms){
   // Run the timers due during this interval, including any newly scheduled timers.
   for(;;){
     const next=[...timers.entries()].sort((a,b)=>a[1].delay-b[1].delay)[0];
     const delay=next?Math.min(ms,next[1].delay):ms;
     for(const t of timers.values())t.delay-=delay;
     ms-=delay;
     if(!next||next[1].delay>0)return;
     timers.delete(next[0]);next[1].fn();
   }
 }
 return {rec,ctx,calls,messages,tick};
}
test('an interim transcript is finalized by stopping recognition after speech ends',()=>{
 const h=harness();h.rec.result('hello Jarvis');h.rec.onspeechend();h.tick(400);
 assert.equal(h.rec.stopped,1);assert.equal(h.calls.length,0);
 h.rec.result('hello Jarvis',true);h.rec.onend();h.tick(3000);
 assert.deepEqual(h.calls,[[true,'hello Jarvis']]);
});
test('a stable interim transcript also requests final without speechend event',()=>{
 const h=harness();h.rec.result('what time is it');h.tick(1500);assert.equal(h.rec.stopped,1);
 h.rec.result('what time is it',true);assert.deepEqual(h.calls,[[true,'what time is it']]);
});
test('a final transcript on recognition end submits once rather than waiting indefinitely',()=>{
 const h=harness();h.rec.result('test voice',true);h.rec.onend();h.tick(900);assert.deepEqual(h.calls,[[true,'test voice']]);
});
test('late final recognition after end is accepted during a bounded grace period',()=>{
 const h=harness();h.rec.result('hello');h.rec.onend();h.rec.result('hello',true);h.tick(450);assert.deepEqual(h.calls,[[true,'hello']]);
});
test('unconfirmed interim words remain an unsent draft and never trigger the model',()=>{
 const h=harness();h.rec.result('unfinished');h.tick(1500);h.tick(3000);
 assert.equal(h.calls.length,0);assert.equal(h.ctx.ask.value,'unfinished');assert.match(h.messages[0],/press Send/);
});
test('the hard deadline requests finalization even if partial updates keep arriving',()=>{
 const h=harness();for(let i=0;i<36;i++){h.rec.result('partial words '+i);h.tick(500)}assert.equal(h.rec.stopped,1);assert.equal(h.calls.length,0);
});

test('final words submit promptly on speech end and do not double send',()=>{
 const h=harness();h.rec.result('quick test',true);h.rec.onspeechend();h.tick(179);assert.equal(h.calls.length,0);
 h.tick(1);h.rec.onend();h.tick(20000);assert.deepEqual(h.calls,[[true,'quick test']]);
});
test('no early submit if speech resumes during a final-result pause',()=>{
 const h=harness();h.rec.result('draft',true);h.tick(150);h.rec.result('draft a reply',false);h.tick(400);
 assert.equal(h.calls.length,0);h.rec.result('draft a reply',true);h.tick(360);assert.deepEqual(h.calls,[[true,'draft a reply']]);
});
