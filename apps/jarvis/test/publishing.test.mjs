import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {marketingReview,marketingBytes,reviewDigest} from '../lib/marketing-review.mjs'
import {runPublication} from '../lib/marketing-publisher.mjs'
const now=Date.now(), owner='owner',slot='2026-12-24-pm',video=Buffer.from('exact video'),sha256=createHash('sha256').update(video).digest('hex')
const draft={slot,postId:'11111111-1111-4111-8111-111111111111',revision:'abcdef12',publicationId:'22222222-2222-4222-8222-222222222222',account:'buxmeapp',caption:'Example',sha256,publishAt:new Date(now+3600000).toISOString(),credits:0,aiDisclosure:true,at:now-1000}
const digest=reviewDigest(owner,draft)
test('explicit authorization separate from quality review; mismatched and unauthorized denied',async()=>{
 const pair=generateKeyPairSync('ed25519'),db={settings:{}},store={mode:'supabase',read:async()=>db,update:async(_,f)=>{f(db);return db}},env={JARVIS_PC_PUBLIC_KEY:Buffer.from(pair.publicKey.export({format:'pem',type:'spki'})).toString('base64')}
 const call=(id,body)=>marketingReview({request:{method:body?'POST':'GET'},access:{buxme:'required',userId:id},store,day:'test',env,json:(value,status=200)=>({value,status}),readJson:async()=>body})
 await call(owner,{action:'register',draft,signature:sign(null,marketingBytes(owner,draft),pair.privateKey).toString('base64')})
 const auth={action:'authorize_publication',digest,reviewed:true,publicAcknowledged:true}
 assert.equal((await call(owner,auth)).status,409)
 assert.equal((await call(owner,{action:'approve',digest,reviewed:true})).value.review.state,'approved')
 assert.equal((await call(owner,{...auth,publicAcknowledged:false})).status,400)
 assert.equal((await call(owner,{...auth,digest:'b'.repeat(64)})).status,409)
 assert.equal((await call('other',auth)).status,409)
 const ok=await call(owner,auth);assert.equal(ok.value.review.state,'publication_authorized');assert.equal(ok.value.publicationStarted,false)
})
test('native publisher verifies fresh authorization and local bytes; never retries attempted submit',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-pub-')),work=path.join(root,'queue',slot);fs.mkdirSync(work,{recursive:true});fs.writeFileSync(path.join(work,'preview.mp4'),video)
 try{
 const job={slot,caption:draft.caption,sha256},receipt={...draft}
 const review={draft,digest,state:'approved',approvedAt:new Date(now-500).toISOString(),publicationAuthorizedAt:new Date(now).toISOString()}
 let calls=[],live={owner,review},api=async()=>({ok:true,json:async()=>live}),invoke=async(r,s,m,c)=>{calls.push(m);fs.writeFileSync(path.join(work,'native-publication.json'),JSON.stringify({digest,state:'attempted'}))}
 const run=()=>runPublication({root,job,receipt,review,owner,api,now,invoke})
 await run();assert.deepEqual(calls,[])
 review.state='publication_authorized';live={owner:'other',review};await assert.rejects(run(),/Authorization changed/)
 live={owner,review};fs.writeFileSync(path.join(work,'preview.mp4'),'tampered');await assert.rejects(run(),/Video changed/)
 fs.writeFileSync(path.join(work,'preview.mp4'),video);await run();await run();assert.deepEqual(calls,['publish','status'])
 fs.writeFileSync(path.join(work,'native-publication.json'),JSON.stringify({digest,state:'scheduled'}));await run();assert.deepEqual(calls,['publish','status'])
 }finally{fs.rmSync(root,{recursive:true,force:true})}
})
