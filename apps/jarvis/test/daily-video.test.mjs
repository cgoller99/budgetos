import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {dailyVideo} from '../lib/daily-video.mjs'
import {createTask} from '../lib/worker.mjs'
import {emptyState} from '../lib/store.mjs'
const owner='fixture',key=createHash('sha256').update(owner).digest('hex')
function setup(){
 const now=Date.parse('2026-12-31T13:02:00Z'),state=emptyState('2026-12-31')
 state.tasks.push({createdAt:new Date(now-86400000).toISOString(),status:'completed',pc:{kind:'buxme-video',owner,ready:true,sha:'a'.repeat(64),decision:'accepted'}})
 const settings={pcHeartbeat:{owner,protocol:12,at:now},delegationControls:{},socialJobs:{}}
 const readSelected=async()=>({settings})
 const store={mode:'supabase',readSelected:async()=>state,update:async(_,fn)=>{fn(state);return state}}
 const args={store,snapshot:structuredClone(state),queue:{mode:'supabase',readSelected},marketing:{readSelected},now,createTask,env:{JARVIS_PRIVATE_DRAFTS:'1',JARVIS_PC_PUBLIC_KEY:'test'}}
 return {args,state,settings}
}
test('two stale snapshots only create one private task with scheduler evidence',async()=>{
 const {args,state}=setup()
 assert.equal(await dailyVideo(args),'queued')
 assert.equal(await dailyVideo(args),'held')
 const t=state.tasks[1]
 assert.equal(state.tasks.length,2);assert.equal(t.status,'pc_pending')
 assert.equal(t.audit.at(-1).actor,'scheduler');assert.deepEqual(t.externalSideEffects,[])
})
test('pending reviews, pauses, stale heartbeat, unresolved delivery and changed decisions block scheduling',async()=>{
 for(const change of [x=>delete x.args.snapshot.tasks[0].pc.decision,x=>x.settings.delegationControls[key]={paused:true},x=>x.settings.pcHeartbeat.at-=151000,x=>x.settings.socialJobs[key]=[{state:'uncertain'}],x=>delete x.state.tasks[0].pc.decision,x=>x.args.snapshot.tasks[0].createdAt=new Date(x.args.now-1000).toISOString(),x=>x.args.now+=1200000,x=>x.settings.marketingReviews={[key]:{state:'approved'}}]){
  const x=setup();change(x);assert.notEqual(await dailyVideo(x.args),'queued');assert.equal(x.state.tasks.length,1)
 }
})
