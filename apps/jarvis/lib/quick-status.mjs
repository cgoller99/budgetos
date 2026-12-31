import {revenueWork} from './revenue-work.mjs';
import {publisherControl,publisherStatus} from './social.mjs';
import {dayKey} from './routing.mjs';
import {verifiedDaily} from './owner-notices.mjs';
import {createHash} from 'node:crypto';
import {validApprovedNote} from './approved-memory.mjs';
import {requestPrivateVideo,videoState} from './draft.mjs';

const video=/^(?:(?:(?:what(?:'s| is) (?:the )?(?:status (?:of|on) )?(?:my |the )?|(?:show|check|open|review|play|make|generate|create|prepare|render|draft) (?:me )?(?:the |a |my |another |an? new |next |latest )?|(?:where|how) (?:is|are) (?:my |the )?|is (?:my |the )?)(?:next |latest |new )?(?:bux ?me )(?:promo(?:tional)? |marketing )?(?:video|reel|draft)s?(?: ready| done| doing| status)?|(?:make|create|prepare|generate|render|check|show) (?:me )?(?:a |the |my |another )?(?:promo |marketing |new )?(?:video|reel) for bux ?me|bux ?me (?:video|reel|draft)(?: status)?|(?:is |where is |show |check )(?:my |the )?(?:next |latest )?(?:video|reel) (?:for bux ?me|ready)))$/i;
const status=/^(?:what(?:'s| is) (?:left|next|pending|still open)(?: (?:for me|on my list|on jarvis|to do|in tasks))?|where (?:did we leave off|were we)|(?:show|list|check|read)(?: me)? (?:the |my )?(?:open |pending |unfinished )?(?:tasks|jobs)|(?:what|which) (?:tasks|jobs) (?:are |do i have )?(?:still )?(?:open|pending|left|unfinished)|(?:task|job) status)$/i;
const clean=s=>typeof s==='string'&&validApprovedNote(s)?s.replace(/\s+/g,' ').slice(0,128):'Private task';
const selected=(store,day,fields)=>store.readSelected?store.readSelected(day,fields):store.read(day);
export function quickIntent(text){
  const t=text.trim().replace(/^(?:hey[ ,]+)?jarvis[ ,]+/i,'').replace(/^(?:can you |could you )?(?:please )?/i,'').replace(/[.!? ]+$/,'').replace(/’/g,"'");
  if(/^(?:how (?:can|do|should) (?:we|i) make (?:more )?money(?: today)?|(?:show (?:me )?)?(?:my |our )?(?:revenue opportunities|revenue plan|next sales task)|what(?:'s| is) (?:my |our |the )?next (?:sales|revenue) (?:task|move|opportunity))$/i.test(t))return 'revenue';
  if(/^(?:did you (?:post|publish)(?: (?:the |a )?(?:buxme )?(?:video|reel))?(?: today)?|(?:what|where) (?:did you (?:post|publish)|have you (?:posted|published))(?: today)?|(?:show |check )?(?:my |the )?(?:buxme )?(?:publishing|posting|social media|post) status|(?:can you post|is (?:the )?publisher (?:ready|online)))$/i.test(t))return 'publishing';
  if(/^(?:what (?:did you (?:do|finish|complete)|have you (?:done|finished|completed)) today|(?:show |read )?(?:my )?(?:daily report|today's report|daily progress))$/i.test(t))return 'daily';
  if(/^(?:make|create|generate|prepare|render) (?:me )?(?:a |the |my |another |a new |the next )?(?:private )?(?:(?:bux ?me )(?:promo(?:tional)? |marketing )?(?:video|reel)|(?:promo(?:tional)? |marketing )?(?:video|reel) for bux ?me)$/i.test(t))return 'render';
  if(video.test(t))return 'video';
  if(status.test(t))return 'work';
}
export async function quickStatus({intent,owner,store,statusStore,day,now=Date.now(),env,createTask}){
  if(!owner||!intent)return;
  const key=createHash('sha256').update(owner).digest('hex');
  if(intent==='revenue'){
    const state=await selected(store,day,['settings.revenueWork','settings.proactiveSourcesAt','settings.sources.drivenest','leads','previews','salesOutreach','drafts','inbox']);
    const [first]=revenueWork(state,new Date(now)).items;
    return {reply:first?first.title+'. '+first.next+' Open Tasks for the private review. Nothing was sent.':'All current revenue suggestions are hidden for review. Nothing was sent.',source:'revenue-review',model:''};
  }
  if(intent==='publishing'){
    const marketing=statusStore?.('marketing-review-v1'),queue=statusStore?.('delegations-v1');
    const answer=reply=>({reply,source:'marketing-status',model:''});
    if(!marketing||!queue)return answer('Publishing records are unavailable.');
    const [snapshot,control]=await Promise.all([selected(marketing,day,['settings.socialJobs','settings.publisherSeen','settings.marketingReviews']),publisherControl(queue,owner,day,now)]);
    const s=snapshot.settings||{},jobs=s.socialJobs?.[key]||[],legacy=s.marketingReviews?.[key]?.delivery;
    const today=at=>Number.isSafeInteger(at)&&at<=now&&dayKey(new Date(at))===day;
    const names={INSTAGRAM:'Instagram',TIKTOK:'TikTok',YOUTUBE:'YouTube'};
    const confirmed=new Set(jobs.filter(j=>j.state==='completed'&&today(j.updated)&&Object.hasOwn(names,j.platform)).map(j=>names[j.platform]));
    if(legacy?.state==='completed'&&today(legacy.at))confirmed.add('Instagram');
    const summary=confirmed.size?'JARVIS received delivery confirmation today for '+[...confirmed].join(', ')+'.':'No JARVIS delivery receipt today. Other apps may have posted.';
    const waiting=jobs.some(j=>j.state==='draft'&&now<j.expires);
    const issue=jobs.some(j=>['failed','blocked','uncertain'].includes(j.state)&&today(j.updated));
    const reason=publisherStatus(control,s.publisherSeen?.[key],now);
    return answer([summary,issue?'Check Marketing for a failed or unconfirmed post.':'',waiting?'A draft needs your approval.':'',reason||'The publisher checked in recently.'].filter(Boolean).join(' '));
  }
  if(intent==='daily'){
    const {settings:s={}}=await selected(statusStore?.('delegations-v1')||store,day,['settings.delegations','settings.delegationControls']);
    const job=s.delegations?.find(j=>j.owner===owner&&j.authorization?.policy==='daily-private-business-v1'&&j.authorization.day===day);
    const result=verifiedDaily(job,owner);
    let reply='No verified daily report yet today.';
    if(result)reply='Windows confirmed today’s private '+result.brand+' '+result.kind+' report. This confirms only the report. It does not confirm a video, post or sale.';
    else if(job?.status==='failed')reply='Today’s private review failed. Check Tasks for details.';
    else if(job?.status==='cancelled')reply='Today’s private review was cancelled.';
    else if(s.delegationControls?.[key]?.paused)reply='Windows execution is paused. No verified daily report yet today.';
    else if(job?.status==='approved')reply='Today’s private review is queued. Windows has yet to confirm completion.';
    return {reply,source:'daily-status',model:''};
  }
  if(intent==='video'||intent==='render'){
    const marketing=statusStore?.('marketing-review-v1');
    if(!marketing)return {reply:'The video queue is unavailable. No new video was requested.',source:'marketing-status',model:''};
    const snapshot=await selected(marketing,day,['settings.marketingReviews']);
    const r=snapshot.settings?.marketingReviews?.[key];
    // Prefer the real signed campaign. Do not overwrite an active or uncertain delivery.
    const idle=!r||(r.draft?.account==='buxmeapp'&&(
      r.delivery?.state==='completed'||(!r.delivery&&r.state==='awaiting_review'&&Date.parse(r.draft.publishAt)<=now)));
    if(idle&&intent==='render'){
      const reply=await requestPrivateVideo({store,queue:statusStore('delegations-v1'),owner,day,now,env,createTask});
      return {reply,source:'video-request',model:''};
    }
    if(idle&&store){
      const local=videoState((await selected(store,day,['tasks'])).tasks,owner,now);
      if(local)return {reply:local,source:'video-request',model:''};
    }
    let reply='There is no signed Buxme video draft in Marketing yet. Check the Windows video queue.';
    if(r?.draft?.account==='buxmeapp'){
      const delivery=r.delivery?.state;
      if(delivery==='completed')reply=r.delivery.postUrl?'Instagram delivery completed. The link is in Marketing.':'Instagram reports completion. The public link is unconfirmed.';
      else if(delivery)reply='The last Instagram delivery status was '+String(delivery).replace(/[^A-Za-z-]/g,'').slice(0,38)+'. Check Marketing before retrying.';
      else if(Date.parse(r.draft.publishAt)<=now)reply='The last video’s proposed time has passed. There is no delivery receipt. Check Marketing for a replacement.';
      else if(r.state==='publication_authorized')reply='You authorized this Instagram draft. I am still waiting for a delivery receipt.';
      else if(r.state==='approved')reply='You approved the video. Open Marketing to authorize Instagram publishing.';
      else reply=(r.previewReady?'Your private Buxme video is ready to play in Marketing.':'The Buxme draft is waiting for its private video preview.')+' It still needs your review. Nothing is scheduled.';
    }
    return {reply,source:'marketing-status',model:''};
  }
  if(intent!=='work')return;
  const queue=statusStore?.('delegations-v1')||store;
  const fields=['settings.delegations','settings.delegationControls','settings.pcHeartbeat'];
  const [state,queueState]=queue===store?[await selected(store,day,['tasks',...fields])]:
    await Promise.all([selected(store,day,['tasks']),selected(queue,day,fields)]);
  const settings=(queueState||state).settings;
  const paused=settings?.delegationControls?.[key]?.paused===true;
  const seen=settings?.pcHeartbeat;
  const connected=seen?.owner===owner&&now>=seen.at&&now-seen.at<=150000;
  const items=[];
  const statuses={pc_pending:'waiting for Windows',proposed:'needs approval',approved:'approved',queued:'queued',running:'running',failed:'failed — check before retrying',in_progress:'in progress'};
  const add=(row,title)=>{
    if(!Object.hasOwn(statuses,row?.status))return;
    items.push({text:clean(title),state:statuses[row.status],at:Date.parse(row.updatedAt||row.createdAt||row.at)||0});
  };
  for(const row of state.tasks||[])if((!row.owner||row.owner===owner)&&(!row.pc||row.pc.owner===owner))add(row,row.pc?.kind==='buxme-video'?'Private Buxme video':row.title);
  for(const row of settings?.delegations||[])if(row.owner===owner)add(row,row.plan?.objective);
  items.sort((a,b)=>b.at-a.at);
  const pc=paused?'Windows jobs are paused.':connected?'Windows checked in recently.':'The Windows connection is unconfirmed.';
  const summary=items.length?items.length+' task'+(items.length===1?' needs':'s need')+' attention. '+items.slice(0,3).map(i=>i.text+' ('+i.state+')').join('. ')+'.':'No pending or failed tasks in the JARVIS queue.';
  return {reply:summary+' '+pc,source:'task-status',model:''};
}
