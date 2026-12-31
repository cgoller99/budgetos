import {dayKey} from './routing.mjs'
import {social,publisherControl} from './social.mjs'
import {verify,createHash} from 'node:crypto'
const fields=['slot','postId','revision','publicationId','account','caption','sha256','publishAt','credits','aiDisclosure','at']
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function marketingBytes(owner,d){return Buffer.from(JSON.stringify(['marketing-review-v1',owner,...fields.map(k=>d[k])]))}
export function deliveryBytes(owner,d){return Buffer.from(JSON.stringify(['marketing-delivery-v1',owner,d.digest,d.postId,d.publicationId,d.state,d.postUrl,d.at]))}
export function previewBytes(owner,digest,sha){return Buffer.from(JSON.stringify(['marketing-preview-v1',owner,digest,sha]))}
const previewCap=3000000
export function isMarketingVideo(bytes,sha){return Buffer.isBuffer(bytes)&&bytes.length>12&&bytes.length<=previewCap&&createHash('sha256').update(bytes).digest('hex')===sha&&bytes.subarray(4,8).toString()==='ftyp'&&bytes.includes(Buffer.from('avc1'))&&bytes.includes(Buffer.from('mp4a'))}
export function reviewDigest(owner,d){return createHash('sha256').update(marketingBytes(owner,d)).digest('hex')}
function valid(d){
 if(!d||Object.keys(d).sort().join(',')!==fields.slice().sort().join(','))return false
 return /^\d{4}-\d{2}-\d{2}-(am|pm)$/.test(d.slot)&&uuid.test(d.postId)&&/^[a-z0-9-]{5,64}$/i.test(d.revision)&&uuid.test(d.publicationId)&&d.account==='buxmeapp'&&typeof d.caption==='string'&&d.caption.length>1&&d.caption.length<=2200&&/^[a-f0-9]{64}$/.test(d.sha256)&&Number.isFinite(Date.parse(d.publishAt))&&Number.isSafeInteger(d.at)&&d.at<=Date.now()+90000&&d.at>0&&d.credits===0&&d.aiDisclosure===true
}
export async function marketingReview({request,access,tasks,queue,store,day,env,json,readJson,media}){
 if(access?.buxme!=='required'||!access.userId)return json({error:'Owner required'},403)
 if(store.mode!=='supabase')return json({error:'Persistent review store required'},503)
 const owner=access.userId,key=createHash('sha256').update(owner).digest('hex')
 const row=s=>s.settings?.marketingReviews?.[key]??null
 const previewKey='marketing/'+key+'/preview.mp4'
 if(request.method==='GET'){
  const old=row(await store.read(day))
  const query=new URL(request.url||'https://example.invalid').searchParams
  if(query.get('preview')!=='1'&&old?.state==='publication_authorized'&&queue){
   const control=await publisherControl(queue,owner,day)
   if(control.paused||control.changedAt>Date.parse(old.publicationAuthorizedAt))return json({owner,review:{...old,state:'publication_paused'}})
  }
  if(query.get('preview')!=='1')return json({owner,review:old?{...old,previewReady:old.previewReady===true}:null})
  if(!old||old.digest!==query.get('digest')||old.previewReady!==true)return json({error:'Exact private preview unavailable'},404)
  if(!media)return json({error:'Private preview storage unavailable'},503)
  try{const bytes=await media.get(previewKey);if(!isMarketingVideo(bytes,old.draft.sha256))return json({error:'Preview identity changed'},409)
   return new Response(bytes,{headers:{'content-type':'video/mp4','content-length':String(bytes.length),'cache-control':'private, no-store','x-content-type-options':'nosniff','x-content-sha256':old.draft.sha256}})
  }catch{return json({error:'Private preview unavailable'},503)}
 }
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request,4200000)
 if(b?.action==='social')return social({b,owner,store,tasks,queue,day,env,json,media})
 if(b?.action==='upload_preview'){
  if(Object.keys(b).sort().join(',')!=='action,digest,media,signature'||!/^[a-f0-9]{64}$/.test(b.digest)||typeof b.media!=='string'||b.media.length>4000000||typeof b.signature!=='string')return json({},400)
  const old=row(await store.read(day));if(!old||old.digest!==b.digest)return json({error:'Draft changed'},409)
  try{if(!verify(null,previewBytes(owner,b.digest,old.draft.sha256),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(b.signature,'base64')))return json({},403)}catch{return json({},403)}
  const bytes=Buffer.from(b.media,'base64');if(!isMarketingVideo(bytes,old.draft.sha256))return json({error:'Preview identity invalid'},422)
  if(!media?.putMarketingPreview)return json({error:'Private preview storage unavailable'},503)
  try{
   if(old.previewReady!==true){await media.putMarketingPreview(previewKey,bytes);if(!isMarketingVideo(await media.get(previewKey),old.draft.sha256))throw Error('Stored preview identity mismatch')}
   const saved=await store.update(day,s=>{const current=row(s);if(!current||current.digest!==b.digest)throw Error('Draft changed');current.previewReady=true})
   return json({owner,review:row(saved)})
  }catch{return json({error:'Private preview could not be verified'},503)}
 }
 if(b?.action==='register'){
  const d=b.draft
  if(!valid(d)||typeof b.signature!=='string'||Object.keys(b).sort().join(',')!=='action,draft,signature')return json({},400)
  try{if(!verify(null,marketingBytes(owner,d),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(b.signature,'base64')))return json({},403)}catch{return json({},403)}
  const digest=reviewDigest(owner,d)
  try{
   const saved=await store.update(day,s=>{
    s.settings.marketingReviews??={}
    const old=row(s)
    if(old?.digest===digest)return
    if(old&&d.at<=old.draft.at)throw Error('Stale receipt')
    s.settings.marketingReviews[key]={draft:d,digest,state:'awaiting_review',approvedAt:null,previewReady:false}
   })
   return json({owner,review:row(saved)})
  }catch(e){return json({error:'Stale receipt or store unavailable'},e.status===503?503:409)}
 }
 if(b?.action==='approve'){
  if(Object.keys(b).sort().join(',')!=='action,digest,reviewed'||b.reviewed!==true||!/^[a-f0-9]{64}$/.test(b.digest))return json({},400)
  try{
   const saved=await store.update(day,s=>{
    const old=row(s)
    if(!old||old.digest!==b.digest||Date.parse(old.draft.publishAt)<=Date.now())throw Error('Stale or expired approval')
    if(old.state==='approved')return
    if(old.state!=='awaiting_review')throw Error('Unexpected state')
    old.state='approved';old.approvedAt=new Date().toISOString()
   })
   return json({owner,review:row(saved),publicationStarted:false})
  }catch(e){return json({error:'Draft changed, expired or unavailable'},e.status===503?503:409)}
 }
 if(b?.action==='authorize_publication'){
  if(queue&&(await publisherControl(queue,owner,day)).paused)return json({error:'Windows execution is paused'},409)
  if(Object.keys(b).sort().join(',')!=='action,digest,publicAcknowledged,reviewed'||b.reviewed!==true||b.publicAcknowledged!==true||!/^[a-f0-9]{64}$/.test(b.digest))return json({},400)
  try{
   const saved=await store.update(day,s=>{
    const old=row(s)
    if(!old||old.digest!==b.digest||Date.parse(old.draft.publishAt)<=Date.now())throw Error('Stale or expired authorization')
    if(old.state==='publication_authorized')return
    if(s.settings.socialJobs?.[key]?.some(j=>j.platform==='INSTAGRAM'&&j.authorizedDay&&(j.sha===old.draft.sha256||j.authorizedDay===dayKey(new Date(old.draft.publishAt)))))throw Error('Instagram slot already authorized')
    if(old.state!=='approved'||!old.approvedAt)throw Error('Quality review required')
    old.state='publication_authorized';old.publicationAuthorizedAt=new Date().toISOString()
   })
   return json({owner,review:row(saved),publicationStarted:false})
  }catch(e){return json({error:'Review required, draft changed, expired or unavailable'},e.status===503?503:409)}
 }
 if(b?.action==='record_publication'){
  const d=b.delivery
  const states=['attempted','provider-response','submission-unconfirmed','draft','scheduled','submitted','inProgress','completed','failed','cancelled','reconciliationRequired','refused']
  if(!d||Object.keys(d).sort().join(',')!=='at,digest,postId,postUrl,publicationId,state'||!states.includes(d.state)||!Number.isSafeInteger(d.at)||d.at>Date.now()+90000||!uuid.test(d.postId)||!uuid.test(d.publicationId)||!/^[a-f0-9]{64}$/.test(d.digest)||!(d.postUrl===null||typeof d.postUrl==='string'&&/^https:\/\/(www\.)?instagram\.com\//.test(d.postUrl)))return json({},400)
  try{if(!verify(null,deliveryBytes(owner,d),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(b.signature,'base64')))return json({},403)}catch{return json({},403)}
  try{
   const saved=await store.update(day,s=>{
    const old=row(s)
    if(!old||old.state!=='publication_authorized'||old.digest!==d.digest||old.draft.postId!==d.postId||old.draft.publicationId!==d.publicationId)throw Error('Publication identity mismatch')
    if(old.delivery&&old.delivery.at>=d.at)return
    if(old.delivery?.state==='completed'&&d.state!=='completed')throw Error('Cannot downgrade completion')
    old.delivery=d
   })
   return json({owner,review:row(saved)})
  }catch(e){return json({error:'Publication receipt rejected'},e.status===503?503:409)}
 }
 return json({},400)
}

