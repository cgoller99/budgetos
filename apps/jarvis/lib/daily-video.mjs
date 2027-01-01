import {createHash} from 'node:crypto'
import {dayKey} from './routing.mjs'
import {requestPrivateVideo,videoState} from './draft.mjs'

// Piggyback on the first quarter-hour of each hour. Never generate or publish here.
export async function dailyVideo({snapshot,store,queue,marketing,env,createTask,now}){
 const date=new Date(now),day=dayKey(date)
 if(date.getUTCMinutes()>=15||!queue||!marketing||env.JARVIS_PRIVATE_DRAFTS!=='1'||!env.JARVIS_PC_PUBLIC_KEY)return 'inactive'
 const videos=snapshot.tasks.filter(t=>t.pc?.kind==='buxme-video')
 const owner=videos[0]?.pc.owner
 if(!owner||videos.some(t=>t.pc.owner!==owner))return 'no unique owner'
 if(snapshot.tasks.length>=200||snapshot.tasks.some(t=>t.status==='pc_pending'))return 'busy'
 if(videos.some(t=>t.status!=='completed'||!t.pc.ready||!['accepted','revise'].includes(t.pc.decision)||!/^[a-f0-9]{64}$/.test(t.pc.sha||'')||!Number.isFinite(Date.parse(t.createdAt))))return 'review required'
 if(videoState(videos,owner,now))return 'daily limit'
 const key=createHash('sha256').update(owner).digest('hex')
 const {settings}=await marketing.readSelected(day,['settings.marketingReviews','settings.socialJobs'])
 const campaign=settings?.marketingReviews?.[key]
 if(campaign&&campaign.delivery?.state!=='completed'&&!(campaign.state==='awaiting_review'&&!campaign.delivery&&Date.parse(campaign.draft?.publishAt)<=now))return 'campaign pending'
 if((settings?.socialJobs?.[key]||[]).some(j=>!['completed','cancelled'].includes(j.state)))return 'delivery pending'
 // Reuse the manual queue's live pause, heartbeat, capacity and atomic duplicate checks.
 const message=await requestPrivateVideo({store,queue,owner,day,now,env,createTask,scheduled:true})
 return message.startsWith('Queued a private')?'queued':'held'
}
