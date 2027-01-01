import {randomUUID,createHash} from 'node:crypto';
import {validApprovedNote} from './approved-memory.mjs';

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const safeLabel=(value,max)=>typeof value==='string' && value.length<=max &&
  !/[\x00-\x1f\x7f]/.test(value) && (!value || validApprovedNote('Note '+value));
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const visible=(state,owner)=>(state.memory||[]).filter(row=>row.owner===owner &&
  uuid.test(row.id)&&uuid.test(row.rev??row.id)&&validApprovedNote(row.text)).map(row=>({
    id:row.id,revision:row.rev??row.id,text:row.text,at:row.at,
    title:safeLabel(row.title,80)&&row.title?row.title:row.text.slice(0,60),
    links:safeLabel(row.links,240)?row.links:'',synced:row.synced===true
  }));

// Only the original workspace administrator can reconcile pre-account records.
const legacyOwner='2062b2b2-f80f-4782-be2d-e0da8d0755c8';
const eligible=r=>r&&Object.keys(r).every(k=>['at','id','text','kind'].includes(k))&&uuid.test(r.id)&&
  Number.isFinite(Date.parse(r.at))&&validApprovedNote(r.text);
const version=r=>createHash('sha256').update(JSON.stringify([r.id,r.at,r.kind,r.text])).digest('hex');
const legacy=state=>(state.memory||[]).filter(eligible).map(r=>({id:r.id,text:r.text,at:r.at,revision:version(r)}));

// Reuses the PC's signed owner-note protocol. Never infer ownership of legacy notes.
export async function ownerNotes({request,access,store,day,json,readJson,now=Date.now}){
  const owner=access?.userId;
  if(access?.buxme!=='required'||!owner)return json({error:'Owner access required.'},403);
  if(!['supabase','redis'].includes(store.mode))return json({error:'Account memory storage unavailable.'},503);
  const reply=(state,extra={})=>json({notes:visible(state,owner),...extra},200,{'Cache-Control':'private, no-store'});
  const review=request.headers?.get('x-jarvis-legacy')==='review';
  if(review&&(owner!==legacyOwner||request.headers.get('x-jarvis-client')!=='dashboard'))return json({},403);
  if(request.method==='GET'){
    const state=store.readSelected?await store.readSelected(day,['memory']):await store.read(day);
    return reply(state,review?{legacy:legacy(state)}:{});
  }
  if(request.method!=='POST')return json({},405);
  const b=await readJson(request,4200);
  if(b?.action==='adopt'){
    if(!review)return json({},403);
    if(!uuid.test(b.id)||!/^([a-f0-9]{64})$/.test(b.revision)||Object.keys(b).length!==3)return json({},400);
    try{
      const saved=await store.update(day,state=>{
        const rows=(state.memory||[]).filter(n=>n.id===b.id);
        const r=rows[0];
        if(rows.length!==1||!eligible(r)||version(r)!==b.revision)fail('Note changed. Reopen older notes.',409);
        if(state.memory.some(n=>n.owner===owner&&n.text===r.text))fail('Already saved in your account.',409);
        Object.assign(r,{owner,rev:randomUUID(),synced:false,supersedes:null});
      });
      return reply(saved,{legacy:legacy(saved),savedId:b.id});
    }catch(e){return json({error:e.status===409?e.message:'Refresh to confirm the save.'},e.status===409?409:503)}
  }
  if(!b||!['create','edit'].includes(b.action)||Object.keys(b).some(k=>!['action','title','text','links','id','revision'].includes(k))
     ||(b.action==='edit'?(!uuid.test(b.id)||!uuid.test(b.revision)):('id' in b||'revision' in b))
     ||!validApprovedNote(b.text)||!safeLabel(b.title,80)||!b.title.trim()||!safeLabel(b.links??'',240))
    return json({error:'Use a title up to 80 characters and a non-sensitive, single-line note of 3–500 characters.'},400);
  const text=b.text.trim(),title=b.title.trim(),links=(b.links??'').trim();
  let savedId;
  try{
    const saved=await store.update(day,state=>{
      const notes=state.memory??=[];
      const same=notes.find(n=>n.owner===owner&&n.text===text);
      if(b.action==='create'){
        if(same){savedId=same.id;return}
        if(notes.length>=80)fail('Memory is full. Existing notes have been preserved.',409);
        savedId=randomUUID();
        notes.push({id:savedId,owner,text,title,links,at:new Date(now()).toISOString(),synced:false,supersedes:null,kind:'instruction'});
        return;
      }
      const note=notes.find(n=>n.owner===owner&&n.id===b.id);
      if(!note||(note.rev??note.id)!==b.revision)fail('This note changed. Refresh Memory before editing.',409);
      if(same&&same!==note)fail('That memory already exists.',409);
      savedId=note.id;
      if(note.text===text&&note.title===title&&(note.links??'')===links)return;
      Object.assign(note,{title,links,text,rev:randomUUID(),supersedes:b.revision,
        synced:false,at:new Date(now()).toISOString(),kind:'correction'});
    });
    return reply(saved,{savedId});
  }catch(e){
    return json({error:e.status===409?e.message:'Could not confirm the save. Refresh Memory before retrying.'},e.status===409?409:503);
  }
}
