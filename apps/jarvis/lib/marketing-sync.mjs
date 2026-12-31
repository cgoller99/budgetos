import {syncSocial} from './social-worker.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {sign,createHash} from 'node:crypto'
import {runPublication} from './marketing-publisher.mjs'
import {marketingBytes,reviewDigest,deliveryBytes,previewBytes,isMarketingVideo} from './marketing-review.mjs'
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))
function put(file,data){const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(data));fs.renameSync(tmp,file)}
const REVIEW_INTERVAL=10*60*1000
export async function syncMarketing({api,owner,privateKey,root='D:/Jarvis/openclaw-runtime-dec13/marketing',now=Date.now(),publish=runPublication}){
 try{await syncSocial({api,owner,privateKey,root,now})}catch{console.warn("Private social sync unavailable. Check the Windows worker.")}
 const q=path.join(root,'queue')
 if(!fs.existsSync(q))return
 const jobs=fs.readdirSync(q).filter(x=>/^\d{4}-\d{2}-\d{2}-(am|pm)\.json$/.test(x)).map(file=>read(path.join(q,file)))
 const j=jobs.find(x=>x.state==='awaiting_approval')
 if(!j)return
 const receipt=read(path.join(q,j.slot,'provider-draft-receipt.json'))
 const dest=receipt.response?.destinations?.[0]
 if(receipt.state!=='draft_saved'||receipt.sha256!==j.sha256||receipt.response?.text!==j.caption||receipt.quote!==0||receipt.response?.destinations?.length!==1||dest?.status!=='draft'||dest?.isAiGenerated!==true||dest?.platform!=='INSTAGRAM'||dest?.publicationId!==receipt.publicationId)return
 const draft={slot:j.slot,postId:receipt.postId,revision:receipt.revision,publicationId:receipt.publicationId,account:'buxmeapp',caption:j.caption,sha256:j.sha256,publishAt:dest.scheduledFor,credits:0,aiDisclosure:true,at:Date.parse(receipt.updated_at)}
 const digest=reviewDigest(owner,draft)
 const marker=path.join(root,'dashboard-sync.json')
 const previous=fs.existsSync(marker)?read(marker):null
 if(Date.parse(draft.publishAt)<=now&&!fs.existsSync(path.join(q,j.slot,'native-publication.json'))){if(previous?.digest===digest&&previous.state!=='expired')put(marker,{digest,at:now,state:'expired'});return}
 if(previous?.digest===digest&&now-previous.at<REVIEW_INTERVAL)return
 const response=previous?.digest===digest?await api():await api({action:'register',draft,signature:sign(null,marketingBytes(owner,draft),privateKey).toString('base64')})
 if(!response.ok)throw Error('Marketing dashboard sync rejected')
 const data=await response.json(),review=data.review
 if(data.owner!==owner||review?.digest!==digest||reviewDigest(owner,review.draft)!==digest)throw Error('Marketing receipt mismatch')
 if(!['awaiting_review','approved','publication_authorized'].includes(review.state))throw Error('Unknown review state')
 let previewAttempted=previous?.digest===digest&&previous.previewAttempted===true
 if(review.previewReady===false&&!previewAttempted&&review.state!=='publication_authorized'){
  const video=path.join(q,j.slot,'preview.mp4')
  if(fs.statSync(video).size<=3000000){
   const bytes=fs.readFileSync(video)
   if(isMarketingVideo(bytes,draft.sha256)){
    // Durable marker before transfer; uncertain or failed upload is not retried automatically.
    previewAttempted=true;put(marker,{digest,at:now,state:review.state,previewAttempted})
    try{const res=await api({action:'upload_preview',digest,media:bytes.toString('base64'),signature:sign(null,previewBytes(owner,digest,draft.sha256),privateKey).toString('base64')})
     if(!res.ok)throw Error('Preview rejected')
     const saved=await res.json();if(saved.owner!==owner||saved.review?.digest!==digest||saved.review.previewReady!==true)throw Error('Preview receipt mismatch')
    }catch{/* Review remains available; PC file is preserved. */}
   }
  }
 }
 if(['approved','publication_authorized'].includes(review.state)){
   const video=path.join(q,j.slot,'preview.mp4')
   if(createHash('sha256').update(fs.readFileSync(video)).digest('hex')!==draft.sha256)throw Error('Local video changed')
   const stamp=Date.parse(review.approvedAt)
   if(!Number.isFinite(stamp)||stamp<draft.at||stamp>now+90000)throw Error('Invalid review timestamp')
   // A review is NOT authorization to post. Preserve the exact approval locally
   // so a separate publisher can request distinct, explicit publication consent.
   put(path.join(q,j.slot,'owner-review.json'),{schema:1,digest,draft,approvedAt:review.approvedAt,publicationAuthorized:false})
 }
 put(marker,{digest,at:now,state:review.state,previewAttempted})
 if(review.state==='publication_authorized'){
   const result=await publish({root,job:j,receipt,review,owner,api,now})
   if(result){
    const delivery={digest,postId:draft.postId,publicationId:draft.publicationId,state:result.state,postUrl:result.postUrl??null,at:Date.parse(result.at)}
    if(result.digest!==digest||result.postId!==draft.postId||result.publicationId!==draft.publicationId||!Number.isFinite(delivery.at))throw Error('Native delivery identity mismatch')
    const res=await api({action:'record_publication',delivery,signature:sign(null,deliveryBytes(owner,delivery),privateKey).toString('base64')})
    if(!res.ok)throw Error('Delivery receipt not persisted')
    const saved=await res.json()
    if(saved.owner!==owner||saved.review?.digest!==digest||saved.review?.delivery?.at!==delivery.at)throw Error('Delivery receipt mismatch')
    if(delivery.state==='completed'&&delivery.postUrl)put(path.join(q,j.slot+'.json'),{...j,state:'published'})
   }
 }
}
