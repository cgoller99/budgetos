// Preserve full immutable signed daily results while maintaining a bounded live queue.
// The archival move and new queue entry happen in the same CAS update.
export const LIVE_LIMIT=40;
const ARCHIVE_LIMIT_BYTES=500000;
const ARCHIVE_AFTER_MS=7*86400000;
const validSha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function archivedJobs(settings){return Array.isArray(settings?.delegationArchive)?settings.delegationArchive:[]}
export function allDelegations(settings){return [...archivedJobs(settings),...(settings?.delegations||[])]}
function eligible(row,owner,now){
 const day=row.authorization?.day;
 const at=typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)?Date.parse(day+'T23:59:59Z'):NaN;
 return row.owner===owner&&row.authorization?.policy==='daily-private-business-v1'&&row.status==='completed'&&validSha(row.sha)&&row.bindingVersion===2&&validSha(row.receipt)&&Number.isFinite(at)&&+now-at>=ARCHIVE_AFTER_MS;
}
export function canMakeRoom(settings,owner,now){
 const jobs=settings?.delegations||[];
 return jobs.length<LIVE_LIMIT||jobs.filter(j=>eligible(j,owner,now)).length>jobs.length-LIVE_LIMIT;
}
export function makeRoom(settings,owner,now){
 const jobs=settings.delegations||[];
 if(jobs.length<LIVE_LIMIT)return true;
 const candidates=jobs.filter(j=>eligible(j,owner,now)).sort((a,b)=>a.authorization.day.localeCompare(b.authorization.day));
 const need=jobs.length-LIVE_LIMIT+1;
 if(candidates.length<need)return false;
 // Reclaim several slots at once without touching recent or manual jobs.
 const move=candidates.slice(0,Math.max(need,jobs.length-25));
 const archive=archivedJobs(settings);
 if(new Set([...archive,...jobs].map(x=>x.id)).size!==archive.length+jobs.length)return false;
 if(Buffer.byteLength(JSON.stringify([...archive,...move]),'utf8')>ARCHIVE_LIMIT_BYTES)return false;
 const moved=new Set(move.map(j=>j.id));
 settings.delegationArchive=[...archive,...move];
 settings.delegations=jobs.filter(j=>!moved.has(j.id));
 return true;
}