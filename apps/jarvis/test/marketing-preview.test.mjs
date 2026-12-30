import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {marketingReview,marketingBytes,previewBytes,reviewDigest} from '../lib/marketing-review.mjs';
import {syncMarketing} from '../lib/marketing-sync.mjs';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const bytes=Buffer.from('0000ftyp00000000avc1mp4a');const sha256=createHash('sha256').update(bytes).digest('hex');
const owner='owner',pair=generateKeyPairSync('ed25519');
const env={JARVIS_PC_PUBLIC_KEY:Buffer.from(pair.publicKey.export({format:'pem',type:'spki'})).toString('base64')};
const draft={slot:'2026-12-30-am',postId:'11111111-1111-4111-8111-111111111111',revision:'abcdef12',publicationId:'22222222-2222-4222-8222-222222222222',account:'buxmeapp',caption:'Test',sha256,publishAt:new Date(Date.now()+86400000).toISOString(),credits:0,aiDisclosure:true,at:Date.now()};
const digest=reviewDigest(owner,draft);
function fixture(){
 const db={settings:{}},store={mode:'supabase',read:async()=>db,update:async(_,f)=>{f(db);return db}};
 let stored=null,uploads=0;
 const media={putMarketingPreview:async(key,b)=>{assert.match(key,/^marketing\/[a-f0-9]{64}\/preview\.mp4$/);uploads++;stored=Buffer.from(b)},get:async()=>stored};
 const call=(id,body,url='https://test.invalid/api/marketing-review',buxme='required')=>marketingReview({request:{method:body?'POST':'GET',url},access:{buxme,userId:id},store,day:'test',env,json:(value,status=200)=>Response.json(value,{status}),readJson:async()=>body,media});
 return {call,media,uploads:()=>uploads};
}
const register={action:'register',draft,signature:sign(null,marketingBytes(owner,draft),pair.privateKey).toString('base64')};
const upload={action:'upload_preview',digest,media:bytes.toString('base64'),signature:sign(null,previewBytes(owner,digest,sha256),pair.privateKey).toString('base64')};
test('owner-scoped signed exact preview: reject forgery and changed bytes; save once',async()=>{
 const f=fixture(),url='https://test.invalid/api/marketing-review?preview=1&digest='+digest;
 assert.equal((await f.call(owner,register)).status,200);
 assert.equal((await f.call(owner,null,url)).status,404);
 assert.equal((await f.call('other',upload)).status,409);
 assert.equal((await f.call(owner,{...upload,signature:'bad'})).status,403);
 assert.equal((await f.call(owner,{...upload,media:Buffer.from('invalid').toString('base64')})).status,422);
 const r=await f.call(owner,upload);assert.equal(r.status,200);const data=await r.json();assert.equal(data.review.previewReady,true);assert.equal(data.review.state,'awaiting_review');
 assert.equal((await f.call(owner,upload)).status,200);assert.equal(f.uploads(),1);
 assert.equal((await f.call('other',null,url)).status,404);
 assert.equal((await f.call(owner,null,url,'not-owner')).status,403);
 const video=await f.call(owner,null,url);assert.equal(video.headers.get('x-content-sha256'),sha256);assert.deepEqual(Buffer.from(await video.arrayBuffer()),bytes);
});
test('native sync uploads preview only once, without publication',async()=>{
 const f=fixture(),root=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-preview-')),slot=draft.slot,q=path.join(root,'queue',slot);
 try{fs.mkdirSync(q,{recursive:true});fs.writeFileSync(path.join(q,'preview.mp4'),bytes);
 const job={slot,state:'awaiting_approval',sha256,caption:draft.caption},dest={status:'draft',platform:'INSTAGRAM',isAiGenerated:true,publicationId:draft.publicationId,scheduledFor:draft.publishAt};
 const receipt={state:'draft_saved',sha256,postId:draft.postId,revision:draft.revision,publicationId:draft.publicationId,quote:0,updated_at:new Date(draft.at).toISOString(),response:{text:draft.caption,destinations:[dest]}};
 fs.writeFileSync(path.join(root,'queue',slot+'.json'),JSON.stringify(job));fs.writeFileSync(path.join(q,'provider-draft-receipt.json'),JSON.stringify(receipt));
 const run=now=>syncMarketing({api:b=>f.call(owner,b),owner,privateKey:pair.privateKey,root,now,publish:()=>assert.fail('Publisher called without authorization')});
 await run(Date.now());assert.equal(f.uploads(),1);await run(Date.now()+610000);assert.equal(f.uploads(),1);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
