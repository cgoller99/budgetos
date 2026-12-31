import {test} from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,randomUUID,createHash} from 'node:crypto'
import {marketingReview} from '../lib/marketing-review.mjs'
import {syncSocial} from '../lib/social-worker.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
function fixture(){
 const owner='owner',data={settings:{}},file=Buffer.from('sample'),sha=createHash('sha256').update(file).digest('hex')
 const {privateKey,publicKey}=generateKeyPairSync('ed25519')
 const task={status:'completed',pc:{id:'a'.repeat(24),owner,sha,kind:'buxme-video',decision:'accepted',ready:true}}
 const store={mode:'supabase',read:async()=>structuredClone(data),update:async(_,f)=>{f(data);return structuredClone(data)}}
 const api=(b,userId=owner)=>marketingReview({request:{method:'POST'},access:{buxme:'required',userId},store,tasks:{read:async()=>({tasks:[task]})},env:{JARVIS_PC_PUBLIC_KEY:Buffer.from(publicKey.export({type:'spki',format:'pem'})).toString('base64')},media:{get:async()=>file},json:(v,status=200)=>Response.json(v,{status}),readJson:async()=>({action:'social',...b})})
 const prepare={op:'prepare',platform:'INSTAGRAM',title:'Buxme',caption:'Plan ahead',rights:true,music:true,sha}
 return {api,owner,privateKey,prepare,task}
}
test('video acceptance, account isolation, rights, TikTok consent and duplicate controls',async()=>{
 const {api,prepare,task}=fixture()
 for(const x of [{rights:false},{platform:'TIKTOK',music:false},{platform:'X'},{sha:'b'.repeat(64)}])assert.ok(!(await api({...prepare,...x})).ok)
 assert.equal((await api(prepare,'other')).status,409)
 task.pc.decision='revise';assert.equal((await api(prepare)).status,409);task.pc.decision='accepted'
 assert.ok((await api(prepare)).ok)
 assert.equal((await api(prepare)).status,409)
 assert.deepEqual((await (await api({op:'list'},'other')).json()).jobs,[])
 const {job}=await (await api({op:'next'})).json()
 assert.equal((await api({op:'receipt',id:job.id,receipt:{id:job.id,state:'completed',at:Date.now()}})).status,403)
 assert.ok((await api({op:'cancel',id:job.id})).ok)
 assert.equal((await (await api({op:'next'})).json()).job,null)
})
for(const platform of ['INSTAGRAM','TIKTOK','YOUTUBE'])test(platform+' exact owner approval, signed draft and verified delivery',async()=>{
 const f=fixture(),root=fs.mkdtempSync(path.join(os.tmpdir(),'publisher-'))
 try{
 fs.writeFileSync(path.join(root,'social_bridge.py'),'')
 const {api,prepare}=f
 await api({...prepare,platform})
 const tick=invoke=>syncSocial({...f,root,invoke,now:Date.now()+600000})
 const ids={postId:randomUUID(),publicationId:randomUUID(),revision:'verified-123'}
 await tick(async(_,p)=>{assert.equal(p.job.platform,platform);assert.equal(Buffer.from(p.video,'base64').toString(),'sample');return {...ids,state:'draft'}})
 const read=async()=>(await (await api({op:'list'})).json()).jobs[0]
 const draft=await read();assert.equal(draft.state,'draft')
 assert.equal((await (await api({op:'next'})).json()).job,null)
 const auth={op:'authorize',id:draft.id,sha:prepare.sha,...ids,public:true}
 for(const x of [{public:false},{revision:'changed'},{publicationId:randomUUID()}])assert.equal((await api({...auth,...x})).status,409)
 assert.ok((await api(auth)).ok);assert.equal((await api(auth)).status,409)
 await tick(async(_,p)=>{assert.equal(p.job.state,'authorized');return {state:'submitted'}})
 assert.equal((await read()).state,'submitted')
 await tick(async(_,p)=>{assert.equal(p.job.state,'submitted');return {state:'completed'}})
 assert.equal((await read()).state,'completed')
 assert.equal((await api({...prepare,platform})).status,409)
 }finally{fs.rmSync(root,{recursive:true,force:true})}
})
