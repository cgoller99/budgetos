import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const html=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url))).html
const source=html.slice(html.indexOf('function beginBarge('),html.indexOf('function stopVoice()'))
async function simulate(error,echo=true){
 let calls=0,stops=0,interrupts=0,tick,level=0
 const track={stop(){stops++},getSettings:()=>({echoCancellation:echo})}
 const navigator={mediaDevices:{getUserMedia:async()=>{if(++calls===1&&error)throw {name:error};return {getTracks:()=>[track],getAudioTracks:()=>[track]}}}}
 class AudioContext{async resume(){}async close(){}createAnalyser(){return {getFloatTimeDomainData:b=>b.fill(level)}}createMediaStreamSource(){return {connect(){}}}}
 const ctx={navigator,current:()=>true,window:{AudioContext},stopBarge:null,setInterval:f=>{tick=f},clearInterval(){tick=null}}
 vm.runInNewContext(source,ctx);ctx.beginBarge(1,()=>interrupts++)
 await new Promise(r=>setImmediate(r))
 if(tick){
  for(const n of [0,0,.08,0,.08,.08]){level=n;tick()}
  assert.equal(interrupts,0);tick()
 }
 return [calls,stops,interrupts]
}
test('interrupt on sustained input, ignore a click, release capture',async()=>{
 assert.deepEqual(await simulate(),[1,1,1])
 assert.deepEqual(await simulate('OverconstrainedError'),[2,1,1])
})
test('no permission retry or listening on unverified fallback',async()=>{
 assert.deepEqual(await simulate('NotAllowedError'),[1,0,0])
 assert.deepEqual(await simulate('TypeError',false),[2,1,0])
})
test('natural British voice takes priority over generic device voices',()=>{
 const expr=html.match(/const gb=(voices\.find[\s\S]*?voices\[0\]);if\(!gb\)/)[1]
 const voices=['Google UK English Male','Microsoft George','Microsoft Ryan Online (Natural)'].map(name=>({name}))
 assert.equal(vm.runInNewContext(expr,{voices}),voices[2])
 assert.equal(vm.runInNewContext(expr,{voices:voices.slice(0,2)}),voices[1])
})
