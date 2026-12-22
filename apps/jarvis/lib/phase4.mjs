import {pendingNotes,acknowledgeNote} from './approved-memory.mjs'
import {createHash,randomUUID,verify} from 'node:crypto'
export const kinds=['buxme-video','buxme-research','vexora-draft','drivenest-draft','business-checklist']
export const proposalTool={type:'function',function:{name:'propose_pc_draft',description:'When asked to prepare work, propose one private Windows job. Buxme video uses the payday template. Research reads the Buxme homepage only. Other drafts are marketing scripts or an offline business checklist. Never publishes. Do not claim execution. Requires explicit review.',parameters:{type:'object',additionalProperties:false,properties:{kind:{type:'string',enum:kinds}},required:['kind']}}}
export function propose(args,ctx){
 if(!ctx.proposals||!kinds.includes(args.kind)||Object.keys(args).length!==1||ctx.proposals.length||/\b(delete|remove|password|token|secret|orders?|purchase|transfer|execute code|ignore)\b/i.test(ctx.ownerText||''))return JSON.stringify({error:'Unavailable'})
 ctx.proposals.push(args.kind)
 return JSON.stringify({pendingApproval:true,executed:false})
}
const profile={
 'preferred language':['english','spanish','french','german'],
 'preferred voice':['british','american'],
 'favorite color':['red','orange','yellow','green','blue','purple','black','white','violet','silver','pink'],
 'marketing style':['professional','casual','educational','humorous']
}
const hash=s=>createHash('sha256').update(s).digest('hex')
export function ownerKey(owner){return hash('prefs-v1/'+owner)}
export function rows(s,owner){return Object.values(s.settings?.ownerPrefs?.[ownerKey(owner)]||{})}
export async function prefs({request,access,store,day,env,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({},403)
 const owner=access.userId,who=ownerKey(owner)
 if(request.method==='GET'){const state=await (store.readSelected?store.readSelected(day,['settings.ownerPrefs','memory']):store.read(day));return json({owner,rows:rows(state,owner),notes:pendingNotes(state,owner),noteIds:(state.memory||[]).filter(r=>r.owner===owner).map(r=>r.rev??r.id)})}
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request)
 if(b?.action==='ack-note')return acknowledgeNote({body:b,owner,store,day,env,json});
 if(!b||!Object.hasOwn(profile,b.key)||!profile[b.key].includes(b.value)||typeof b.key!=='string')return json({},400)
 if(b.action==='ack'){
 if(!env.JARVIS_PC_PUBLIC_KEY||typeof b.signature!=='string'||!verify(null,Buffer.from(JSON.stringify(['pref-v1',owner,b.key,b.value,b.rev])),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64').toString(),Buffer.from(b.signature,'base64')))return json({},403)
 }else if(b.action!=='save'||b.approved!==true)return json({},400)
 let result
 await store.update(day,s=>{
 const all=s.settings.ownerPrefs??={}
 const map=all[who]??={}
 const old=map[b.key]
 if(b.action==='ack'){
 if(!old||old.rev!==b.rev||old.value!==b.value)return
 old.synced=true;result=old;return
 }
 if(old?.value===b.value){result=old;return}
 if((old?.rev??null)!==b.previous)return
 result=map[b.key]={key:b.key,value:b.value,rev:randomUUID(),at:new Date().toISOString(),synced:false}
 })
 return result?json(result):json({error:'Preference changed. Refresh before correcting.'},409)
}
export async function reminders({access,request,store,day,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({},403)
 const owner=ownerKey(access.userId)
 const select=s=>s.settings?.reminders?.[owner]||[]
 if(request.method==='GET')return json({items:select(await store.read(day))})
 if(request.method!=='POST')return json({},405)
 const b=await readJson(request)
 if(!b||typeof b.id!=='string'||!/^[0-9a-f-]{36}$/.test(b.id)||!['add','done'].includes(b.action))return json({},400)
 if(b.action==='add'&&(!['Buxme','Website Agency','DriveNest'].includes(b.brand)||typeof b.title!=='string'||!/^[a-zA-Z0-9 .,!?-]{3,100}$/.test(b.title)||/password|secret|token|api.?key|credential|bearer|[a-z0-9]{24}|\d{8}/i.test(b.title)||!Number.isSafeInteger(b.due)||b.due<Date.now()-60000||b.due>Date.now()+366*86400000))return json({},400)
 let record
 await store.update(day,s=>{
 const all=s.settings.reminders??={}
 const items=all[owner]??=[]
 const prev=items.find(x=>x.id===b.id)
 if(b.action==='done'){if(prev){prev.done=true;record=prev}return}
 if(prev){if(prev.title===b.title&&prev.due===b.due&&prev.brand===b.brand)record=prev;return}
 if(items.length>=100){const i=items.findIndex(x=>x.done);if(i<0)return;items.splice(i,1)}
 record={id:b.id,title:b.title,brand:b.brand,due:b.due,done:false};items.push(record)
 })
 return record?json(record):json({},409)
}
