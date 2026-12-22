// Explicit owner notes; same hosted memory and existing Windows vault.
import {verify} from 'node:crypto';
const id=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validApprovedNote=v=>typeof v==='string'&&v.trim().length>=3&&v.length<=500&&!/[\u0000-\u001f\u007f]|password|passphrase|passcode|api[ _-]?key|secret|credential|bearer|access[ _-]?token|private[ _-]?key|seed phrase|sk-[a-z0-9]|[a-z0-9_-]{28,}|(?:\d[ -]?){9,}/i.test(v);
export function payload(row){return {id:row.rev??row.id,text:row.text,at:row.at,supersedes:row.supersedes??null}}
export const pendingNotes=(state,owner)=>(state.memory||[]).filter(r=>r.owner===owner&&!r.synced&&id.test(r.rev??r.id)&&validApprovedNote(r.text)).slice(0,4).map(payload);
export function noteAckBytes(owner,row){return Buffer.from(JSON.stringify(['approved-note-v1',owner,row.rev??row.id,row.text,row.at,row.supersedes??null]))}
export async function acknowledgeNote({body,owner,store,day,env,json}){
 if(!body||!id.test(body.id||'')||typeof body.signature!=='string'||body.signature.length>200)return json({},400);
 const denied=Error('Denied'),stale=Error('Stale');
 try{await store.update(day,state=>{
  const row=(state.memory||[]).find(x=>x.owner===owner&&(x.rev??x.id)===body.id);
  if(!row||!validApprovedNote(row.text))throw stale;
  let verified=false;try{verified=verify(null,noteAckBytes(owner,row),Buffer.from(env.JARVIS_PC_PUBLIC_KEY,'base64'),Buffer.from(body.signature,'base64'))}catch{}
  if(!verified)throw denied;
  row.synced=true;
 });return json({ok:true})}catch(e){if(e===denied)return json({},403);if(e===stale)return json({},409);throw e}

}
export function boundMemory(state){
 const rows=state.memory||[];
 if(rows.length>80&&rows.slice(0,-80).some(r=>r.owner))throw Object.assign(Error('Memory capacity reached. Remove an obsolete note explicitly before adding another.'),{status:409});
 state.memory=rows.slice(-80);
}
