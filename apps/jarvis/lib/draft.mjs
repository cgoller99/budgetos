import {verify} from 'node:crypto'
const scopes=['buxme-video','buxme-research','vexora-draft','drivenest-draft','business-checklist']
export async function draft({request,access,store,day,env,createTask,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({},403)
 const owner=access.userId,key=env.JARVIS_PC_PUBLIC_KEY
 if(!key)return json({},503)
 const match=t=>t.pc?.owner===owner&&scopes.includes(t.pc.kind)
 const view=t=>({id:t.pc.id,kind:t.pc.kind,status:t.status,sha:t.pc.sha,ready:t.pc.ready===true})
 if(request.method==='GET')return json({owner,jobs:((await (store.readSelected?store.readSelected(day,['tasks']):store.read(day))).tasks||[]).filter(match).map(view)})
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request)
 if(!b||typeof b.id!=='string'||!/^[a-f0-9]{24}$/.test(b.id)||!scopes.includes(b.kind)||Object.keys(b).some(k=>!['action','kind','id','sha','signature'].includes(k)))return json({},400)
 if(b.action==='complete'){
 if(typeof b.sha!=='string'||!/^[a-f0-9]{64}$/.test(b.sha)||typeof b.signature!=='string'||!verify(null,Buffer.from(JSON.stringify(['draft-v1',owner,b.id,b.kind,b.sha])),Buffer.from(key,'base64').toString(),Buffer.from(b.signature,'base64')))return json({},403)
 }else if(b.action!=='prepare')return json({},400)
 let result
 await store.update(day,s=>{
 let t=s.tasks.find(t=>match(t)&&t.pc.id===b.id)
 if(!t&&b.action==='prepare'){
 if(s.tasks.some(t=>match(t)&&t.status==='pc_pending'))return
 t=createTask(s,{title:'Private draft / '+b.kind+' / '+b.id,business:b.kind==='vexora-draft'?'website-agency':b.kind==='drivenest-draft'?'drivenest':'buxme'},env)
 t.pc={owner,id:b.id,kind:b.kind};t.status='pc_pending'
 }
 if(!t||t.pc.kind!==b.kind)return
 if(b.action==='complete'&&t.status==='pc_pending'){
 t.status='completed';t.completedAt=new Date().toISOString();t.pc.sha=b.sha
 t.audit.push({type:'verified-private-draft',actor:'paired-pc',at:t.completedAt})
 t.result='Private draft verified on PC. No publication.'
 }
 result=view(t)
 })
 return result?json(result):json({},409)
}
