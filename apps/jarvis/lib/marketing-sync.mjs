import fs from 'node:fs'
import path from 'node:path'
import {sign} from 'node:crypto'
import {marketingBytes,reviewDigest} from './marketing-review.mjs'
export async function syncMarketing({api,owner,privateKey,root='D:/Jarvis/openclaw-runtime-dec13/marketing'}){
 const q=path.join(root,'queue')
 if(!fs.existsSync(q))return
 const jobs=fs.readdirSync(q).filter(x=>/^\d{4}-\d{2}-\d{2}-(am|pm)\.json$/.test(x)).map(file=>JSON.parse(fs.readFileSync(path.join(q,file),'utf8').replace(/^\uFEFF/,'')))
 const j=jobs.find(x=>x.state==='awaiting_approval')
 if(!j)return
 const receipt=JSON.parse(fs.readFileSync(path.join(q,j.slot,'provider-draft-receipt.json'),'utf8'))
 const dest=receipt.response?.destinations?.[0]
 if(receipt.state!=='draft_saved'||receipt.sha256!==j.sha256||receipt.response?.text!==j.caption||receipt.quote!==0||dest?.status!=='draft'||dest?.isAiGenerated!==true||dest?.platform!=='INSTAGRAM'||dest?.publicationId!==receipt.publicationId)return
 const draft={slot:j.slot,postId:receipt.postId,revision:receipt.revision,publicationId:receipt.publicationId,account:'buxmeapp',caption:j.caption,sha256:j.sha256,publishAt:dest.scheduledFor,credits:0,aiDisclosure:true,at:Date.parse(receipt.updated_at)}
 const digest=reviewDigest(owner,draft)
 const marker=path.join(root,'dashboard-sync.json')
 if(fs.existsSync(marker)&&JSON.parse(fs.readFileSync(marker,'utf8')).digest===digest)return
 const response=await api({action:'register',draft,signature:sign(null,marketingBytes(owner,draft),privateKey).toString('base64')})
 if(!response.ok)throw Error('Marketing dashboard sync rejected')
 const data=await response.json()
 if(data.owner!==owner||data.review?.digest!==digest)throw Error('Marketing receipt mismatch')
 fs.writeFileSync(marker,JSON.stringify({digest,at:Date.now(),state:data.review.state}))
}

