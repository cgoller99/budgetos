import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {ownerNotes} from '../lib/owner-notes.mjs';
import {glassChat} from '../lib/glassChat.mjs';

const html=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
function cut(begin,end){
 const i=html.indexOf(begin),j=html.indexOf(end,i+1);assert.ok(i>=0&&j>i,begin);return html.slice(i,j);
}
const memory=cut('function persist()','if(!data.businessSeed13)')+
 cut('let noteEpoch=','function draw(c,graph)')+cut('function riskyMemory(t)','function planClip(name)')+
 cut('const neuralReplies=','function connect()');
function setup(){
 const state={memory:[]},counts={speech:0,saves:0,reads:0};
 const store={mode:'supabase',readSelected:async()=>structuredClone(state),
  update:async(d,fn)=>{const copy=structuredClone(state);fn(copy);Object.assign(state,copy);return copy}};
 function open(){
  const events={},nodes={},el=()=>({value:'',textContent:'',isConnected:true,disabled:false,hidden:false});
  const ctx={liveRequest:null,localStorage:{},data:{notes:[{name:'Local',body:'Keep on this device'}]},page:1,selected:-1,
    window:{addEventListener:(name,f)=>(events[name]??=[]).push(f)},document:{getElementById:id=>nodes[id]??=el()},
    save:el(),subject:el(),bodytext:el(),links:el(),editor:{open:false,showModal(){this.open=true},close(){this.open=false}},
    go:i=>ctx.page=i,say:v=>ctx.message=v,eventLog:()=>ctx.persist(),AbortSignal,AbortController,setTimeout,clearTimeout,
    fetch:async(url,opt)=>{
     if(url==='/jarvis/api/speech'){counts.speech++;return new Response(Buffer.alloc(80),{headers:{'content-type':'audio/mpeg'}})}
     assert.equal(url,'/jarvis/api/owner-memory');assert.equal(opt.cache,'no-store');assert.equal(opt.headers['x-jarvis-client'],'dashboard');
     if(opt.method==='GET')counts.reads++;else counts.saves++;
     return ownerNotes({request:opt,access:{buxme:'required',userId:'owner'},store,day:'test',json:(body,status=200)=>Response.json(body,{status}),readJson:async()=>JSON.parse(opt.body)});
    }};
  vm.createContext(ctx);vm.runInContext(memory,ctx);
  return {ctx,nodes,refresh:()=>ctx.refreshAccountNotes(el()),leave:()=>events.pagehide.forEach(fn=>fn())};
 }
 return {state,store,counts,open};
}
test('Glass editor sessions share only account notes, preserve local notes and stop a stale overwrite',async()=>{
 const f=setup(),pc=f.open(),phone=f.open();
 await pc.refresh();pc.ctx.edit(-1);pc.ctx.subject.value='Voice';pc.ctx.bodytext.value='Use British pronunciation.';
 await pc.nodes.saveAccount.onclick();assert.equal(pc.ctx.editor.open,false);assert.equal(f.state.memory.length,1);
 pc.ctx.persist();assert.doesNotMatch(pc.ctx.localStorage.jarvisGlass,/British/);
 assert.match(pc.ctx.localStorage.jarvisGlass,/Keep on this device/);
 await phone.refresh();phone.ctx.edit(1);assert.equal(phone.ctx.save.hidden,true);
 assert.equal(phone.ctx.bodytext.value,'Use British pronunciation.');
 pc.ctx.edit(1);phone.ctx.bodytext.value='Use clear British speech.';await phone.nodes.saveAccount.onclick();
 pc.ctx.bodytext.value='Stale PC correction.';await pc.nodes.saveAccount.onclick();
 assert.equal(pc.ctx.editor.open,true);assert.match(pc.nodes.noteStatus.textContent,/changed/);
 assert.equal(f.state.memory.length,1);assert.equal(f.state.memory[0].text,'Use clear British speech.');
 const recall=user=>glassChat({owner:user,store:f.store,body:{text:'Recall memory: Voice'},env:{},now:()=>new Date(),fetchImpl:()=>assert.fail('Provider called')});
 assert.match((await recall('owner')).reply,/clear British/);assert.doesNotMatch((await recall('other')).reply,/British/);
 phone.leave();assert.equal(phone.ctx.data.notes.length,1);assert.equal(f.counts.reads,2);
});
test('neural response replay is exact, private to one document, limited to eligible text and dropped on exit',async()=>{
 const f=setup(),pc=f.open(),phone=f.open();
 const speak=(d,text='All ready.')=>d.ctx.api('speech/synthesize',{text});
 await speak(pc);await speak(pc);assert.equal(f.counts.speech,1);
 await speak(phone);assert.equal(f.counts.speech,2);
 await speak(pc,'All ready!');assert.equal(f.counts.speech,3);
 for(let i=0;i<2;i++)await speak(pc,'Please change your password.');
 assert.equal(f.counts.speech,5);pc.leave();await speak(pc);assert.equal(f.counts.speech,6);
});
