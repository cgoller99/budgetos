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
 const key=createHash('sha256').update(owner).digest('hex')
 const control={paused:false,changedAt:0},heartbeat={owner,protocol:12,at:Date.now()-1000}
 const queue={read:async()=>({settings:{delegationControls:{[key]:control},pcHeartbeat:heartbeat}})}
 const config={JARVIS_BUXME_YOUTUBE_AUTHORIZED:'1'}
 data.settings.publisherSeen={[key]:Date.now()-5000}
 const api=(b,userId=owner)=>marketingReview({request:{method:'POST'},access:{buxme:'required',userId},store,queue,tasks:{read:async()=>({tasks:[task]})},env:{...config,JARVIS_PC_PUBLIC_KEY:Buffer.from(publicKey.export({type:'spki',format:'pem'})).toString('base64')},media:{get:async()=>file},json:(v,status=200)=>Response.json(v,{status}),readJson:async()=>({action:'social',...b})})
 const prepare={op:'prepare',platform:'INSTAGRAM',title:'Buxme',caption:'Plan ahead',rights:true,music:true,sha}
 return {api,owner,privateKey,prepare,task,key,control,heartbeat,data,queue,config,store}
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
import {quickStatus,quickIntent} from '../lib/quick-status.mjs'
import {dayKey} from '../lib/routing.mjs'
test('fresh PC alone cannot enable publishing, YouTube stays on hold, paused work is not dispatched',async()=>{
 const {api,control,data,key,prepare,heartbeat,config}=fixture()
 delete data.settings.publisherSeen[key]
 delete config.JARVIS_BUXME_YOUTUBE_AUTHORIZED
 const list=async()=> (await api({op:'list'})).json()
 assert.match((await list()).reason,/Waiting/)
 assert.equal((await api(prepare)).status,409)
 await api({op:'next'})
 assert.equal((await list()).reason,'')
 assert.equal((await api(prepare)).status,200)
 const {job}=await (await api({op:'next'})).json()
 assert.equal((await api({...prepare,platform:'YOUTUBE',id:job.id})).status,409)
 control.paused=true
 assert.equal((await api({op:'check',id:job.id})).status,409)
 assert.equal((await (await api({op:'next'})).json()).job,null)
 assert.equal((await api({...prepare,platform:'TIKTOK'})).status,409)
 control.paused=false;heartbeat.at-=180000
 assert.match((await list()).reason,/No recent/)
 assert.equal((await api({op:'cancel',id:job.id})).status,200)
})
test('resuming cannot replay prior approval or obstruct the other platform',async()=>{
 const {api,control,data,key,prepare}=fixture()
 await api(prepare);await api({...prepare,platform:'TIKTOK'})
 const [first,second]=data.settings.socialJobs[key]
 first.state='authorized';first.authorizedAt=Date.now()-20000
 control.changedAt=Date.now()-10000
 assert.equal((await api({op:'check',id:first.id})).status,409)
 assert.equal((await (await api({op:'next'})).json()).job.id,second.id)
})
test('spoken status reads only signed owner records for today, never issues a post',async()=>{
 const {owner,key,store,queue,data}=fixture()
 const now=Date.now(),day=dayKey(new Date(now)),intent=quickIntent('Hey Jarvis, did you post today?')
 assert.equal(intent,'publishing');assert.equal(quickIntent('Post today'),undefined)
 const ask=async()=> (await quickStatus({intent,owner,day,now,statusStore:id=>id==='delegations-v1'?queue:store})).reply
 data.settings.socialJobs={other:[{platform:'YOUTUBE',state:'completed',updated:now}],[key]:[{platform:'TIKTOK',state:'completed',updated:now-86400000}]}
 assert.match(await ask(),/No JARVIS delivery/)
 data.settings.socialJobs[key].push({platform:'INSTAGRAM',state:'completed',updated:now})
 const answer=await ask();assert.match(answer,/Instagram/);assert.doesNotMatch(answer,/TikTok|YouTube/)
})
