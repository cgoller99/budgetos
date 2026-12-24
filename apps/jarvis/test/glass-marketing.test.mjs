import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import vm from 'node:vm'
const html=JSON.parse(await readFile(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html
test('Glass preserves page indices and exposes Marketing after Home',()=>{
 assert.match(html,/const pages=\['Home','Memory','History','Tasks','Activity','Settings','Trading','Businesses','Overview','Finance','Customers','Personal Finances','Deadlines','Music','Marketing'\]/)
 assert.match(html,/if\(i===14\)void marketingBoard\(view\)/)
 assert.match(html,/nav\[0\]\.after\(marketingNav\)/)
 for(const s of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) if(!/type=["']module/.test(s[0].slice(0,100))) new vm.Script(s[1])
})
test('Glass displays signed draft and records exact owner approval without publishing',async()=>{
 const start=html.indexOf('async function marketingBoard(parent){'),end=html.indexOf('function bizFail(parent,name)',start)
 assert.ok(start>=0&&end>start)
 function node(tag,text=''){return {tag,textContent:text,children:[],isConnected:true,disabled:false,replaceChildren(){this.children=[]},setAttribute(){}}}
 const root=node('root');const el=(tag,text,parent,click)=>{const n=node(tag,text);n.onclick=click;parent.children.push(n);return n}
 const digest='a'.repeat(64),draft={account:'buxmeapp',credits:0,caption:'Original review caption',sha256:'b'.repeat(64),slot:'2026-12-24-pm',publishAt:new Date(Date.now()+86400000).toISOString()}
 let state='awaiting_review',sent=[]
 const sandbox={el,bizBox:(p,t)=>el('article',t,p),bizNote:(p,t)=>el('p',t,p),bizGet:async(url)=>{assert.equal(url,'/jarvis/api/marketing-review');return {review:{draft,digest,state}}},confirm:()=>true,fetch:async(url,opt)=>{sent.push({url,body:JSON.parse(opt.body)});state=sent.at(-1).body.action==='authorize_publication'?'publication_authorized':'approved';return {ok:true,json:async()=>({review:{digest,state},publicationStarted:false})}},AbortSignal,Date}
 vm.createContext(sandbox);vm.runInContext(html.slice(start,end),sandbox);await sandbox.marketingBoard(root)
 const all=n=>[n,...n.children.flatMap(all)]
 assert.ok(all(root).some(n=>n.textContent==='Original review caption'))
 const approve=all(root).find(n=>n.textContent==='Record approval');assert.ok(approve);await approve.onclick()
 assert.deepEqual(sent,[{url:'/jarvis/api/marketing-review',body:{action:'approve',digest,reviewed:true}}])
 assert.ok(all(root).some(n=>n.textContent==='Approval recorded. Publication has not started.'))
 const publish=all(root).find(n=>n.textContent==='Authorize Instagram publishing');assert.ok(publish);await publish.onclick()
 assert.deepEqual(sent[1].body,{action:'authorize_publication',digest,reviewed:true,publicAcknowledged:true})
 assert.ok(all(root).some(n=>n.textContent.includes('Publishing authorized.')))
})

