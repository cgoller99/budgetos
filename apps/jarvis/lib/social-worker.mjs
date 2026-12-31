import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {sign} from 'node:crypto'
import {socialBytes,targets} from './social.mjs'
function run(root,payload){
 return new Promise((resolve,reject)=>{
  const proc=spawn('D:/Jarvis/openjarvis-glass-dec13/.venv/Scripts/python.exe',[path.join(root,'social_bridge.py')],{cwd:root,windowsHide:true,stdio:['pipe','pipe','ignore']})
  let out=''
  proc.stdout.on('data',d=>{if(out.length<4096)out+=d})
  proc.on('error',reject);proc.stdin.on('error',reject)
  proc.on('close',code=>{try{resolve(code===0?JSON.parse(out):{state:'uncertain'})}catch{reject(Error('Invalid bridge result'))}})
  proc.stdin.end(JSON.stringify(payload))
 })
}
export async function syncSocial({api,owner,privateKey,root,now,invoke=run}){
 if(!fs.existsSync(path.join(root,'social_bridge.py')))return
 const throttle=path.join(root,'social-check.json')
 if(fs.existsSync(throttle)&&now-fs.statSync(throttle).mtimeMs<300000)return
 fs.writeFileSync(throttle,'{}')
 const post=async b=>{
  const r=await api({action:'social',...b})
  if(!r.ok)throw Error('Owner session or review unavailable')
  return r.json()
 }
 const payload=await post({op:'next'})
 const job=payload.job
 if(!job||payload.owner!==owner||targets[job.platform]!==job.account)return
 const check=await post({op:'check',id:job.id})
 if(check.owner!==owner||JSON.stringify(check.job)!==JSON.stringify(job))return
 const result=await invoke(root,payload)
 if(result.state==='processing')return
 const receipt={id:job.id,state:result.state,postId:job.postId??result.postId??null,publicationId:job.publicationId??result.publicationId??null,revision:job.revision??result.revision??null,at:Date.now()}
 await post({op:'receipt',id:job.id,receipt,signature:sign(null,socialBytes(owner,receipt),privateKey).toString('base64')})
}
