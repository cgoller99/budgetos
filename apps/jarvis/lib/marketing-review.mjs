import {verify,createHash} from 'node:crypto'
const fields=['slot','postId','revision','publicationId','account','caption','sha256','publishAt','credits','aiDisclosure','at']
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function marketingBytes(owner,d){return Buffer.from(JSON.stringify(['marketing-review-v1',owner,...fields.map(k=>d[k])]))}
export function deliveryBytes(owner,d){return Buffer.from(JSON.stringify(['marketing-delivery-v1',owner,d.digest,d.postId,d.publicationId,d.state,d.postUrl,d.at]))}
export function reviewDigest(owner,d){return createHash('sha256').update(marketingBytes(owner,d)).digest('hex')}
function valid(d){
 if(!d||Object.keys(d).sort().join(',')!==fields.slice().sort().join(','))return false
 return /^\d{4}-\d{2}-\d{2}-(am|pm)$/.test(d.slot)&&uuid.test(d.postId)&&/^[a-z0-9-]{5,64}$/i.test(d.revision)&&uuid.test(d.publicationId)&&d.account==='buxmeapp'&&typeof d.caption==='string'&&d.caption.length>1&&d.caption.length<=2200&&/^[a-f0-9]{64}$/.test(d.sha256)&&Number.isFinite(Date.parse(d.publishAt))&&Number.isSafeInteger(d.at)&&d.at<=Date.now()+90000&&d.at>0&&d.credits===0&&d.aiDisclosure===true
}
export async function marketingReview({request,access,store,day,env,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({error:'Owner required'},403)
 if(store.mode!=='supabase')return json({error:'Persistent review store required'},503)
 const owner=access.userId,key=createHash('sha256').update(owner).digest('hex')
 const row=s=>s.settings?.marketingReviews?.[key]??null
 if(request.method==='GET')return json({owner,review:row(await store.read(day))})
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request)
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
    s.settings.marketingReviews[key]={draft:d,digest,state:'awaiting_review',approvedAt:null}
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
  if(Object.keys(b).sort().join(',')!=='action,digest,publicAcknowledged,reviewed'||b.reviewed!==true||b.publicAcknowledged!==true||!/^[a-f0-9]{64}$/.test(b.digest))return json({},400)
  try{
   const saved=await store.update(day,s=>{
    const old=row(s)
    if(!old||old.digest!==b.digest||Date.parse(old.draft.publishAt)<=Date.now())throw Error('Stale or expired authorization')
    if(old.state==='publication_authorized')return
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

