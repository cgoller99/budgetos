import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {reviewDigest} from './marketing-review.mjs'
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))
// The Python bridge is restricted to a dedicated loopback gateway, never the general agent.
function native(root,slot,mode,consent){
 return new Promise((resolve,reject)=>{
  const cp=spawn('D:/Jarvis/openjarvis-glass-dec13/.venv/Scripts/python.exe',[path.join(root,'native_publish.py'),slot,mode],{cwd:root,windowsHide:true,stdio:['pipe','pipe','pipe']})
  let out='',err='';const timer=setTimeout(()=>{reject(Error('Native publication timeout; child may still reconcile; never retry blindly'))},360000)
  cp.stdout.on('data',b=>{if(out.length<8192)out+=b.toString()});cp.stderr.on('data',b=>{if(err.length<2048)err+=b.toString()})
  cp.on('error',e=>{clearTimeout(timer);reject(e)})
  cp.on('close',code=>{clearTimeout(timer);if(code!==0)return reject(Error('Native publication blocked; inspect local receipt'));try{resolve(JSON.parse(out))}catch{reject(Error('Native result unavailable; reconcile only'))}})
  cp.stdin.end(JSON.stringify(consent))
 })
}
export async function runPublication({root,job,receipt,review,owner,api,now=Date.now(),invoke=native}){
 const d=review?.draft,work=path.join(root,'queue',job.slot)
 if(!d||review.state!=='publication_authorized'||reviewDigest(owner,d)!==review.digest||d.slot!==job.slot||d.postId!==receipt.postId||d.revision!==receipt.revision||d.publicationId!==receipt.publicationId||d.sha256!==job.sha256||d.caption!==job.caption||d.credits!==0||d.account!=='buxmeapp'||d.aiDisclosure!==true)return
 const approved=Date.parse(review.approvedAt),authorized=Date.parse(review.publicationAuthorizedAt)
 if(!Number.isFinite(approved)||!Number.isFinite(authorized)||authorized<approved||authorized>now+90000)return
 if(hash(path.join(work,'preview.mp4'))!==d.sha256)throw Error('Video changed')
 // Fresh owner-authenticated read, including emergency-stop checks in the relay API.
 const r=await api();if(!r.ok)throw Error('Owner session unavailable')
 const current=await r.json()
 if(current.owner!==owner||current.review?.state!=='publication_authorized'||current.review?.digest!==review.digest||current.review?.publicationAuthorizedAt!==review.publicationAuthorizedAt||reviewDigest(owner,current.review.draft)!==review.digest)throw Error('Authorization changed')
 const previous=path.join(work,'native-publication.json')
 if(fs.existsSync(previous)){
  const p=read(previous)
  if(p.digest!==review.digest)throw Error('Prior publication identity changed')
  if(['completed','failed','cancelled','reconciliationRequired','refused'].includes(p.state))return p
  if(p.state==='scheduled'&&Date.parse(d.publishAt)>now)return p
  return invoke(root,job.slot,'status',{owner,review})
 }
 if(Date.parse(d.publishAt)<=now)return
 return invoke(root,job.slot,'publish',{owner,review})
}
