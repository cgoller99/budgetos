import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash,generateKeyPairSync} from 'node:crypto'
import {syncMarketing} from '../lib/marketing-sync.mjs'
import {reviewDigest} from '../lib/marketing-review.mjs'
test('native worker receives exact review, throttles, never authorizes publishing, refuses changed video and expires',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-review-'))
 try{
 const slot='2026-12-24-pm',q=path.join(root,'queue',slot),now=Date.now(),owner='owner',privateKey=generateKeyPairSync('ed25519').privateKey
 fs.mkdirSync(q,{recursive:true})
 const video=Buffer.from('test video'),sha256=createHash('sha256').update(video).digest('hex')
 fs.writeFileSync(path.join(q,'preview.mp4'),video)
 const job={slot,state:'awaiting_approval',sha256,caption:'Original caption'},dest={status:'draft',platform:'INSTAGRAM',isAiGenerated:true,publicationId:'pub',scheduledFor:new Date(now+3600000).toISOString()}
 const receipt={state:'draft_saved',sha256,postId:'post',revision:'rev',publicationId:'pub',quote:0,updated_at:new Date(now-1000).toISOString(),response:{text:job.caption,destinations:[dest]}}
 fs.writeFileSync(path.join(root,'queue',slot+'.json'),JSON.stringify(job));fs.writeFileSync(path.join(q,'provider-draft-receipt.json'),JSON.stringify(receipt))
 let calls=0,review
 const api=async body=>{calls++;if(body){review={draft:body.draft,digest:reviewDigest(owner,body.draft),state:'awaiting_review'}}return {ok:true,json:async()=>({owner,review})}}
 const run=ms=>syncMarketing({api,owner,privateKey,root,now:now+ms})
 await run(0);await run(1);assert.equal(calls,1)
 review.state='approved';review.approvedAt=new Date(now+1000).toISOString()
 await run(600001);assert.equal(calls,2)
 const approval=JSON.parse(fs.readFileSync(path.join(q,'owner-review.json'),'utf8'))
 assert.equal(approval.publicationAuthorized,false);assert.equal(approval.digest,review.digest)
 fs.writeFileSync(path.join(q,'preview.mp4'),'changed')
 await assert.rejects(run(1200002),/Local video changed/)
 await run(3600001);assert.equal(calls,3);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'dashboard-sync.json'),'utf8')).state,'expired')
 }finally{fs.rmSync(root,{recursive:true,force:true})}
})
