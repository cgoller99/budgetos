import {createHash} from 'node:crypto'
const digest=b=>createHash('sha256').update(b).digest('hex')
const cap=4000000
function valid(bytes,task){
 if(!bytes.length||bytes.length>cap||digest(bytes)!==task.pc.sha)return false
 if(task.pc.kind==='buxme-video')return bytes.subarray(4,8).toString()==='ftyp'&&bytes.includes(Buffer.from('avc1'))&&bytes.includes(Buffer.from('mp4a'))
 return bytes.length<=32000&&bytes[0]===35&&!bytes.includes(0)
}
export function privateMedia(db,fetcher){
 if(!db)return null
 const bucket='jarvis-private-drafts'
 const root=db.url+'/storage/v1/'
 const call=(path,init={})=>fetcher(root+path,{...init,redirect:'error',headers:{...init.headers,apikey:db.key,Authorization:'Bearer '+db.key},signal:AbortSignal.timeout(15000)})
 async function check(){
 const r=await call('bucket/'+bucket)
 if(!r.ok)throw Error('Private storage unavailable');const config=await r.json();if(config.public!==false||Number(config.file_size_limit)!==cap)throw Error('Private storage restrictions')
 }
 return {
 async setup(){
 const r=await call('bucket/'+bucket)
 if(r.status===400||r.status===404){
 const made=await call('bucket',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:bucket,name:bucket,public:false,file_size_limit:cap,allowed_mime_types:['video/mp4','text/plain']})})
 if(!made.ok)throw Error('Private bucket creation failed')
 }else if(!r.ok)throw Error('Storage connection failed')
 await check()
 },
 async get(key){await check();const r=await call('object/authenticated/'+bucket+'/'+key);if(!r.ok||Number(r.headers.get('content-length'))>cap)throw Error('Unavailable');return Buffer.from(await r.arrayBuffer())},
 async putMarketingPreview(key,bytes){if(!/^marketing\/[a-f0-9]{64}\/preview\.mp4$/.test(key)||!Buffer.isBuffer(bytes)||bytes.length>3000000)throw Error('Invalid marketing preview');await check();const r=await call('object/'+bucket+'/'+key,{method:'POST',headers:{'Content-Type':'video/mp4','x-upsert':'true'},body:bytes});if(!r.ok)throw Error('Marketing preview upload failed')},
 async put(key,bytes,type){await check();const r=await call('object/'+bucket+'/'+key,{method:'POST',headers:{'Content-Type':type,'x-upsert':'false'},body:bytes});if(!r.ok&&r.status!==409)throw Error('Upload failed')}
 }
}
export async function review({request,access,store,day,json,media,path}){
 if(access?.buxme!=='required'||!access.userId)return json({},403)
 if(path==='/api/review/setup'){
 if(request.method!=='POST')return json({},405)
 if(!media?.setup)return json({},503)
 try{await media.setup();return json({ready:true})}catch{return json({error:'Private storage setup unavailable'},503)}
 }
 const owner=access.userId,id=path.split('/').at(-1)
 if(!/^[a-f0-9]{24}$/.test(id))return json({},400)
 const find=s=>s.tasks.find(t=>t.pc?.owner===owner&&t.pc.id===id&&t.status==='completed'&&['buxme-video','buxme-research','vexora-draft','drivenest-draft','business-checklist'].includes(t.pc.kind)&&/^[a-f0-9]{64}$/.test(t.pc.sha))
 const t=find(await store.read(day))
 if(!t)return json({},404)
 if(!media)return json({},503)
 const {sha,kind}=t.pc,video=kind==='buxme-video'
 const type=video?'video/mp4':'text/plain'
 const key=digest(owner)+'/'+id+'/'+sha+(video?'.mp4':'.txt')
 const method=request.method
 if(method==='POST'){
 const decision=request.headers.get('x-draft-review')
 if(!['accepted','revise'].includes(decision)||request.headers.get('if-match')!==sha||!t.pc.ready)return json({},409)
 let ok=false
 await store.update(day,s=>{
 const current=find(s)
 if(!current?.pc.ready||current.pc.sha!==sha)return
 if(current.pc.decision!==decision){
 current.pc.decision=decision
 current.audit.push({type:'review-'+decision,actor:'owner',at:new Date().toISOString(),sha})
 }
 ok=true
 })
 return ok?json({decision,published:false}):json({},409)
 }
 if(!['GET','PUT'].includes(method))return json({},405)
 try{
 if(method==='PUT'){
 if(Number(request.headers.get('content-length'))>cap)return json({},413)
 const bytes=Buffer.from(await request.arrayBuffer())
 if(!valid(bytes,t))return json({},422)
 if(!t.pc.ready)await media.put(key,bytes,type)
 }
 const stored=await media.get(key)
 if(!valid(stored,t))return json({},502)
 if(method==='PUT'){
 if(!t.pc.ready)await store.update(day,s=>{const current=find(s);if(!current||current.pc.sha!==sha)throw Error();current.pc.ready=true})
 return json({ready:true,sha})
 }
 if(!t.pc.ready)return json({},409)
 return new Response(stored,{headers:{'Content-Type':type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'",'X-Content-SHA256':sha}})
 }catch{return json({error:'Verified file unavailable'},503)}
}
