import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,sign} from 'node:crypto'
import {marketingReview,marketingBytes,reviewDigest} from '../lib/marketing-review.mjs'
test('paired receipt, owner scope, exact revision approval, no publication',async()=>{
 const pair=generateKeyPairSync('ed25519'),db={settings:{}},store={mode:'supabase',read:async()=>db,update:async(_,f)=>{f(db);return db}}
 const env={JARVIS_PC_PUBLIC_KEY:Buffer.from(pair.publicKey.export({format:'pem',type:'spki'})).toString('base64')}
 const owner='owner',json=(value,status=200)=>({value,status})
 const call=(id,body)=>marketingReview({request:{method:body?'POST':'GET'},access:{buxme:'required',userId:id},store,day:'test',env,json,readJson:async()=>body})
 const draft={slot:'2026-12-24-pm',postId:'e93a053a-1610-461f-927c-d03f4f2cd394',revision:'535d5dee',publicationId:'ecd038d6-f64f-49c7-a469-d89b18affbd3',account:'buxmeapp',caption:'Sample test caption',sha256:'a'.repeat(64),publishAt:new Date(Date.now()+86400000).toISOString(),credits:0,aiDisclosure:true,at:Date.now()}
 const signature=sign(null,marketingBytes(owner,draft),pair.privateKey).toString('base64')
 assert.equal((await call('other',{action:'register',draft,signature})).status,403)
 assert.equal((await call(owner,{action:'register',draft,signature:'bad'})).status,403)
 assert.equal((await call(owner,{action:'register',draft,signature})).status,200)
 assert.equal((await call('other')).value.review,null)
 assert.equal((await call(owner,{action:'approve',digest:'b'.repeat(64),reviewed:true})).status,409)
 const digest=reviewDigest(owner,draft)
 assert.equal((await call(owner,{action:'approve',digest,reviewed:false})).status,400)
 const approved=await call(owner,{action:'approve',digest,reviewed:true})
 assert.equal(approved.value.review.state,'approved');assert.equal(approved.value.publicationStarted,false)
 assert.equal((await call(owner,{action:'register',draft,signature})).value.review.state,'approved')
})

