import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const html=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url))).html
const chunk=name=>html.slice(html.indexOf(name),html.indexOf('\n}',html.indexOf(name))+2)
test('Marketing verifies a private preview, refreshes acceptance and hides controls on revision without uploading',async()=>{
 let decision=null,bytes='bad'
 const sha=createHash('sha256').update('clip').digest('hex'),ops=[]
 const el=(tag,textContent,parent,onclick)=>{
  const node={tag,textContent,onclick,style:{},children:[],isConnected:true,append(...x){this.children.push(...x)},replaceChildren(){this.children=[]},remove(){parent.children.splice(parent.children.indexOf(this),1)}}
  parent?.append(node);return node
 }
 const root=el('main','')
 const all=n=>[n,...(n.children||[]).flatMap(all)]
 const click=label=>all(root).find(x=>x.textContent===label).onclick()
 const visible=()=>all(root).some(x=>x.tag==='textarea')
 const fetch=async(url,opts)=>{
  if(url.endsWith('marketing-review')){ops.push(JSON.parse(opts.body).op);return Response.json({jobs:[],targets:{},held:['YOUTUBE']})}
  if(!opts.method)return new Response(bytes)
  assert.equal(opts.headers['if-match'],sha)
  decision=opts.headers['x-draft-review'];return Response.json({decision})
 }
 const run=new Function('el','bizBox','bizGet','fetch','document','MutationObserver','URL',chunk('function showReview(')+chunk('async function socialPanel(')+';return socialPanel')
 await run(el,(p,t)=>el('article',t,p),async()=>({jobs:[{kind:'buxme-video',ready:true,sha,id:'test',decision}]}),fetch,{body:root},class{observe(){}},{createObjectURL:()=>''})(root)
 await click('Review draft')
 assert.ok(!all(root).some(x=>x.textContent==='Accept draft'))
 bytes='clip';await click('Review draft');assert.equal(visible(),false)
 await click('Accept draft');assert.equal(visible(),true)
 await click('Review draft');await click('Request changes');assert.equal(visible(),false)
 assert.deepEqual(ops,['list','list','list'])
})
