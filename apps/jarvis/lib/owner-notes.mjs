import {randomUUID} from 'node:crypto';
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

// Reuses the PC's signed owner-note protocol. Never infer ownership of legacy notes.
export async function ownerNotes({request,access,store,day,json,readJson,now=Date.now}){
  const owner=access?.userId;
  if(access?.buxme!=='required'||!owner)return json({error:'Owner access required.'},403);
  if(!['supabase','redis'].includes(store.mode))return json({error:'Account memory storage unavailable.'},503);
  const reply=(state,extra={})=>json({notes:visible(state,owner),...extra},200,{'Cache-Control':'private, no-store'});
  if(request.method==='GET'){
    const state=store.readSelected?await store.readSelected(day,['memory']):await store.read(day);
    return reply(state);
  }
  if(request.method!=='POST')return json({},405);
  const b=await readJson(request,4200);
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
