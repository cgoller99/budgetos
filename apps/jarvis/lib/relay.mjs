import {verify} from 'node:crypto'
export async function relay({request,access,store,day,env,createTask,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({error:'Owner required'},403)
 const key=env.JARVIS_PC_PUBLIC_KEY
 if(!key)return json({error:'PC not paired'},503)
 const owner=access.userId
 const match=t=>t.pc?.owner===owner&&t.pc.kind==='workspace'
 const view=t=>({id:t.pc.id,status:t.status})
 if(request.method==='GET')return json({owner,checks:((await (store.readSelected?store.readSelected(day,['tasks']):store.read(day))).tasks||[]).filter(match).map(view)})
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request)
 if(!b||typeof b.id!=="string"||!/^[a-f0-9]{24}$/.test(b.id)||Object.keys(b).some(k=>!['action','id','signature'].includes(k)))return json({},400)
 if(b.action==='complete'){
 if(typeof b.signature!=="string"||b.signature.length!==88||!verify(null,Buffer.from(JSON.stringify(['workspace-v1',owner,b.id,'verified'])),Buffer.from(key,'base64').toString(),Buffer.from(b.signature||'','base64')))return json({},403)
 }else if(b.action!=='workspace')return json({},400)
 let found
 await store.update(day,s=>{
 let t=s.tasks.find(t=>match(t)&&t.pc.id===b.id)
 if(!t&&b.action==='workspace'){
 if(s.tasks.some(t=>match(t)&&t.status==='pc_pending'))return
 t=createTask(s,{title:'Windows workspace check '+b.id},env)
 t.pc={owner,id:b.id,kind:'workspace'}
 t.status='pc_pending'
 }
 if(!t)return
 if(b.action==='complete'&&t.status==='pc_pending'){
 t.status='completed';t.completedAt=new Date().toISOString()
 t.audit.push({type:'verified-workspace',actor:'paired-pc',at:t.completedAt})
 t.result='Verified workspace report '+b.id+'.md'
 }
 found=view(t)
 })
 return found?json(found):json({},409)
}
