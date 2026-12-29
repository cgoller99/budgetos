import {createHash} from 'node:crypto';
import {allDelegations} from './delegation-history.mjs';
// Owner-scoped readback of the already authenticated delegation queue.
const safe=(v,n=180)=>typeof v==='string'&&!/(password|passphrase|secret|api.?key|bearer |private key|access.token|sk-[a-z0-9]|[a-z0-9_-]{32,})/i.test(v)?v.slice(0,n):'';
const states=new Set(['proposed','approved','completed','cancelled','failed']);
export async function delegatedWork({store,owner,day,query='',limit=6,now=Date.now()}){
 if(!owner||!store)return {ok:false,error:'Owner task source unavailable'};
 const state=await store.read(day);
 const q=String(query).toLowerCase().slice(0,120).trim();
 const paused=state.settings?.delegationControls?.[createHash('sha256').update(owner).digest('hex')]?.paused===true;
 const all=allDelegations(state.settings).filter(r=>r.owner===owner&&states.has(r.status));
 const rows=all.filter(r=>!q||String(r.id).toLowerCase()===q||String(r.plan?.objective||'').toLowerCase().includes(q)).slice(-Math.min(8,Math.max(1,Number(limit)||6))).reverse().map(r=>{
  const verified=r.status==='completed'&&/^[a-f0-9]{64}$/.test(r.sha||'');
  return {id:r.id,objective:safe(r.plan?.objective,500),status:r.status==='completed'&&!verified?'unverified':r.status,verified,
   steps:(r.plan?.steps||[]).slice(0,8).map(s=>({id:s.id,tool:s.tool,after:s.after})),
   checks:verified?(r.checks||[]).map(c=>({brand:c.brand,status:c.status,availability:c.availability})):[],
   privateDrafts:verified?(r.drafts||[]).length:0,
   next:r.status==='proposed'?'Owner approval required':r.status==='approved'?(paused?'Windows execution paused by owner; do not create a duplicate':'Wait for paired Windows worker; do not create a duplicate'):r.status==='failed'?'Review failure before proposing a new plan':verified?'Signed manifest recorded; local report contents are not returned':'No verified completion'};
 });
 const seen=state.settings?.pcHeartbeat;const age=seen?.owner===owner?now-seen.at:Infinity;
 return {ok:true,executionPaused:paused,workerRecentlySeen:age>=0&&age<=150000,rows,total:all.length,note:'Only signed completion is verified; HTTP response is not proof of a sale or checkout. No action performed.'};
}
