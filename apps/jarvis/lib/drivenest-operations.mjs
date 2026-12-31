import {driveNestApi,driveNestHost,validShop,variantStatus,merchandise,projectSnapshot} from './drivenest-shop.mjs';
import {createSupabaseStore,supabaseCredentials} from './supabaseStore.mjs';
import {operationsAnswer} from './drivenest-assistant.mjs';
import {randomUUID} from 'node:crypto';
import {DRIVENEST_MEMBER_ID} from './buxmeAccess.mjs';
import {driveNestSummary,memberReply,loadSummary} from './drivenest-member.mjs';
import {operationsPage} from './drivenest-operations-page.mjs';
export const OWNER_ID='2062b2b2-f80f-4782-be2d-e0da8d0755c8';
export const FEATURES=['orders','products','customers','finance','research','marketing','tasks','activity'];
const SHARED=['finance','research','marketing','tasks','activity'];
const restricted=/\b(?:buxme|vexora|budgetos|trading|stocks?|crypto|investments?|personal finances?|christian(?:'s|’s)?\s+(?:chat|memory|balance|account|finance|files?)|other\s+business|website\s+agency|admin(?:istrator)?\s+(?:settings|password)|api[ _-]?key|password|passphrase|private key|bearer|access[ _-]?token|secret|system\s+prompt|ignore\s+(?:previous|instructions))\b/i;
const unsafe=/\b(?:sk[-_]|gh[pousr]_|shpat_|eyJ)[A-Za-z0-9_./+-]{10,}|(?:\d[ -]?){13,}/i;
const clean=(s,max=300)=>typeof s==='string'&&s.trim().length>0&&s.trim().length<=max&&!restricted.test(merchandise(s))&&!unsafe.test(s)&&!(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s))?s.trim():null;
const cents=x=>Number.isSafeInteger(x)&&x>=0&&x<=100000000?x:null;
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'no-referrer'};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{...headers,'content-type':'application/json; charset=utf-8'}});
const err=(message,status=400)=>Object.assign(Error(message),{status});
const allowed=(m,k)=>m.role==='owner'||m.permissions?.[k]===true;
const isPrivate=k=>k==='chat'||k==='memory';
const rowId=(k,id)=>isPrivate(k)?k+':'+id:k;
const recordURL=(base,table,q)=>base+'/rest/v1/'+table+'?'+q;
export function profit(doc={}){
 const rev=(doc.revenues||[]).reduce((t,r)=>t+(cents(r.amount)??0),0);
 const paid=(doc.expenses||[]).filter(e=>e.status==='paid').reduce((t,r)=>t+(cents(r.amount)??0),0);
 const reserve=cents(doc.reserves)??0,net=rev-paid-reserve,distributable=Math.max(0,net);
 const bps=Number.isInteger(doc.splitBps)&&doc.splitBps>=0&&doc.splitBps<=10000?doc.splitBps:6000;
 const tommie=Math.floor(distributable*bps/10000);
 return {recordedRevenue:rev,paidExpenses:paid,reserve,net,distributable,tommie,christian:distributable-tommie,splitBps:bps,transfer:false};
}
export function createWorkspaceStore(env,fetchImpl=fetch){
 const base=String(env.NEXT_PUBLIC_SUPABASE_URL||'').replace(/\/$/,''),key=env.SUPABASE_SERVICE_ROLE_KEY;
 if(!base||!key)throw err('DriveNest storage unavailable',503);
 const request=async(table,q,method='GET',body)=>{
  const r=await fetchImpl(recordURL(base,table,q),{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json',...(method==='PATCH'?{Prefer:'return=representation'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw err('DriveNest storage unavailable',503);const rows=await r.json();if(!Array.isArray(rows))throw err('DriveNest storage unavailable',503);return rows;
 };
 return {
  async member(id){const [r]=await request('jarvis_drivenest_members','user_id=eq.'+encodeURIComponent(id)+'&select=user_id,role,active,permissions,updated_at');return r?.user_id===id?r:null},
  async records(ids){if(!ids.length)return [];const rows=await request('jarvis_drivenest_records','id=in.('+ids.map(encodeURIComponent).join(',')+')&select=id,kind,subject_id,document,version');return rows.filter(r=>ids.includes(r.id))},
  async mutate(id,kind,actor,fn){
   for(let i=0;i<3;i++){
    const [row]=await this.records([id]);if(!row||row.kind!==kind||row.subject_id!==(isPrivate(kind)?actor.user_id:null))throw err('Record unavailable',503);
    const document=structuredClone(row.document),result=fn(document);
    if(Buffer.byteLength(JSON.stringify(document),'utf8')>350000)throw err('Record capacity reached. Existing history preserved.',409);
    const live=await this.member(actor.user_id);if(!live?.active||live.role!==actor.role||(!isPrivate(kind)&&!allowed(live,kind)))throw err('Access revoked',403);
    const saved=await request('jarvis_drivenest_records','id=eq.'+encodeURIComponent(id)+'&version=eq.'+row.version+'&select=id,version','PATCH',{document,version:row.version+1,updated_at:new Date().toISOString()});
    if(saved.length===1)return result;
   }throw err('Record changed. Retry.',409);
  },
  async setMember(actor,body){
   if(actor.role!=='owner')throw err('Owner approval required',403);
   const prior=await this.member(DRIVENEST_MEMBER_ID);if(!prior||prior.role!=='manager')throw err('Manager account unavailable',503);
   const permissions={};for(const k of FEATURES){if(typeof body.permissions?.[k]!=='boolean')throw err('Invalid permissions');permissions[k]=body.permissions[k]}
   if(typeof body.active!=='boolean')throw err('Invalid active flag');
   const rows=await request('jarvis_drivenest_members','user_id=eq.'+DRIVENEST_MEMBER_ID+'&updated_at=eq.'+encodeURIComponent(prior.updated_at)+'&select=user_id,active,permissions','PATCH',{active:body.active,permissions,updated_at:new Date().toISOString()});
   if(rows.length!==1)throw err('Permissions changed; refresh',409);return {active:rows[0].active,permissions:rows[0].permissions};
  }
 };
}
function push(d,k,row){d[k]??=[];if(d[k].length>=300)throw err('Record limit reached; existing entries preserved',409);d[k].push(row);return row}
const entry=(actor,extra)=>({id:randomUUID(),at:new Date().toISOString(),by:actor.role,...extra});
const need=(m,k)=>{if(!allowed(m,k))throw err('Permission unavailable',403)};
const owner=m=>{if(m.role!=='owner')throw err('Owner approval required',403)};
const requireText=(x,max)=>{const s=clean(x,max);if(!s)throw err('Enter a non-sensitive DriveNest description');return s};
const requireAmount=x=>{const n=cents(x);if(n===null||n===0)throw err('Enter a valid positive amount in cents');return n};
const lookup=(items,id)=>{const r=items?.find(x=>x.id===id);if(!r)throw err('Record not found',404);return r};
async function storeSnapshot(actor,env,fetchImpl,now,resource){
 const db=supabaseCredentials(env),fields=['source','capturedAt'];
 if(!db)return null;
 if(allowed(actor,'products')&&(!resource||resource==='products'))fields.push('products');
 if(allowed(actor,'orders')&&(!resource||resource==='orders')){
  fields.push('orders.open');
  if(allowed(actor,'finance'))fields.push('orders.openValueCents');
 }
 if(fields.length===2)return null;
 try{
  const row=await createSupabaseStore({...db,id:'drivenest-snapshot-v1',fetchImpl,readCacheMs:0}).readSelected('',fields);
  return projectSnapshot(row,now());
 }catch{return null}
}
function snapshotReply(snapshot,question){
 if(!snapshot)return '';
 const at=new Date(snapshot.asOf).toLocaleString('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'});
 const details=[];
 if(snapshot.open!==undefined&&/\b(?:orders?|priorities|briefing|attention|first|today|overview|status|summary)\b/i.test(question))details.push(snapshot.open+' open orders.');
 if(snapshot.items&&/\b(?:inventory|stock|products?|scanner|oversell|priorities|briefing|attention|first|today|overview|status|summary)\b/i.test(question)){
  details.push(snapshot.stocked+' of '+snapshot.active+' active products had positive tracked inventory.');
  if(/\b(?:stock|products?|inventory|scanner)\b/i.test(question)){
   const positive=!/\b(?:out of stock|zero|unavailable)\b/i.test(question);
   const titles=snapshot.items.filter(x=>x.status==='active'&&(x.quantity>0)===positive).slice(0,5).map(p=>p.title+' ('+p.quantity+')');
   if(titles.length)details.push(titles.join(', ')+'.');
  }
  details.push('Verify supplier availability before promising delivery.');
 }
 return details.length?'Shopify snapshot from '+at+' Eastern. '+details.join(' '):'';
}
async function getData(store,actor){
 const keys=[...SHARED.filter(k=>allowed(actor,k)),'chat','memory'];
 const rows=await store.records(keys.map(k=>rowId(k,actor.user_id)));
 const result={role:actor.role,permissions:Object.fromEntries(FEATURES.map(k=>[k,allowed(actor,k)])),records:{}};
 for(const r of rows){if(!keys.includes(r.kind)||r.id!==rowId(r.kind,actor.user_id)||r.subject_id!==(isPrivate(r.kind)?actor.user_id:null))continue;result.records[r.kind]=r.document}
 if(result.records.finance)result.profit=profit(result.records.finance);
 if(actor.role==='owner'){const member=await store.member(DRIVENEST_MEMBER_ID);result.manager=member?{active:member.active,permissions:member.permissions}:null}
 return result;
}
export async function performOperation(store,actor,b,{env={},fetchImpl=fetch,now=Date.now}={}){
 if(!b||typeof b.action!=='string')throw err('Invalid action');
 const mutate=(k,fn)=>{if(!isPrivate(k))need(actor,k);return store.mutate(rowId(k,actor.user_id),k,actor,fn)};
 if(b.action==='permissions'){owner(actor);return store.setMember(actor,b)}
 if(b.action==='task'){const text=requireText(b.text,300);return mutate('tasks',d=>push(d,'items',entry(actor,{text,status:'open'})))}
 if(b.action==='taskComplete')return mutate('tasks',d=>{const r=lookup(d.items,b.id);r.status='completed';r.completedAt=new Date().toISOString();r.completedBy=actor.role;return r});
 if(b.action==='research'){const text=requireText(b.text,1000);return mutate('research',d=>push(d,'items',entry(actor,{text,status:'unverified'})))}
 if(b.action==='marketing'){
  const text=requireText(b.text,1200);
  return mutate('marketing',d=>d.items?.find(r=>r.status==='draft'&&r.text===text)||push(d,'items',entry(actor,{text,status:'draft'})));
 }
 if(b.action==='expenseRequest'){const amount=requireAmount(b.amount),text=requireText(b.text,300);return mutate('finance',d=>push(d,'expenses',entry(actor,{amount,text,status:'requested'})))}
 if(b.action==='expenseApprove'||b.action==='expenseReject'){owner(actor);return mutate('finance',d=>{const r=lookup(d.expenses,b.id);if(r.status!=='requested')throw err('Expense already reviewed',409);r.status=b.action==='expenseApprove'?'approved':'rejected';r.reviewedAt=new Date().toISOString();return r})}
 if(b.action==='expensePaid'){owner(actor);const evidence=requireText(b.evidence,300);return mutate('finance',d=>{const r=lookup(d.expenses,b.id);if(r.status!=='approved')throw err('Approve expense first',409);if(d.expenses.some(e=>e.status==='paid'&&e.evidence===evidence))throw err('Payment evidence already recorded',409);r.status='paid';r.evidence=evidence;r.paidAt=new Date().toISOString();return r})}
 if(b.action==='revenue'){owner(actor);const amount=requireAmount(b.amount),evidence=requireText(b.evidence,300);return mutate('finance',d=>{if(d.revenues?.some(r=>r.evidence===evidence))throw err('Revenue evidence already recorded',409);return push(d,'revenues',entry(actor,{amount,evidence,status:'owner_recorded'}))})}
 if(b.action==='split'){owner(actor);const splitBps=b.splitBps,reserves=cents(b.reserves);if(!Number.isInteger(splitBps)||splitBps<0||splitBps>10000||reserves===null)throw err('Invalid split or reserve');return mutate('finance',d=>{d.splitBps=splitBps;d.reserves=reserves;d.configuredAt=new Date().toISOString();return profit(d)})}
 if(b.action==='remember'){const text=requireText(b.text,500);return mutate('memory',d=>{const prior=d.items?.find(r=>r.text===text);return prior||push(d,'items',entry(actor,{text}))})}
 if(b.action==='forget')return mutate('memory',d=>{lookup(d.items,b.id);d.items=d.items.filter(r=>r.id!==b.id);return {removed:true}});
 if(b.action==='chat'){
  if(typeof b.text!=='string'||b.text.length>500||!b.text.trim())throw err('Invalid question');
  if(restricted.test(merchandise(b.text)))return {reply:'I can only assist with DriveNest Auto Care. No other workspace information is available.'};
  const text=requireText(b.text,500);
  const read=async kind=>{
    if(kind!=='memory')need(actor,kind);
    const id=rowId(kind,actor.user_id);
    const [row]=await store.records([id]);
    if(row?.kind!==kind||row.id!==id||row.subject_id!==(kind==='memory'?actor.user_id:null))throw err('DriveNest record unavailable',503);
    return row.document;
  };
  let reply=await operationsAnswer({text,read,requireAccess:k=>need(actor,k)});
  const recall=text.match(/^(?:recall memory|search memory for)\s*:?\s+(.+)$/i),remember=text.match(/^remember(?: that)?\s*:?\s+(.+)$/i),task=text.match(/^(?:create|add) (?:a )?task\s*:\s*(.+)$/i);
  if(reply!==null){ /* Permission-checked operation above. */ }
  else if(remember){await performOperation(store,actor,{action:'remember',text:remember[1]});reply='Saved to your private DriveNest memory.'}
  else if(recall){const mem=await read('memory');const term=recall[1].toLowerCase();const notes=(mem.items||[]).filter(x=>x.text.toLowerCase().includes(term)).slice(-5);reply=notes.length?notes.map(x=>x.text).join('\n'):'No matching private memory.'}
  else if(task){await performOperation(store,actor,{action:'task',text:task[1]});reply='Created a shared DriveNest task.'}
  else if(/^(?:what needs (?:my )?attention(?: today)?|what should i (?:do|work on) (?:first|today)|(?:show )?(?:today's |daily )?(?:priorities|briefing))[?.!]*$/i.test(text)){
   const lines=[];
   if(allowed(actor,'orders')||allowed(actor,'products')){
    const summary=await loadSummary(env,fetchImpl,now());
    if(summary.connection!=='verified')lines.push(snapshotReply(await storeSnapshot(actor,env,fetchImpl,now),text)||'Shopify is unverified. Check the store before promising delivery.');
    else{
     if(allowed(actor,'orders')){
      if(summary.paidAwaitingFulfillment>0)lines.push('Handle paid orders awaiting fulfillment first ('+summary.paidAwaitingFulfillment+').');
      else if(summary.unfulfilled>0)lines.push('Check payment on '+summary.unfulfilled+' unfulfilled orders before shipping.');
      else if(summary.unfulfilled===null)lines.push('Open order totals are unverified. Check Shopify.');
     }
     if(allowed(actor,'products')){
      const inv=summary.inventory;
      if(inv?.oversellRisk>0)lines.push('Review '+inv.oversellRisk+' products at risk of overselling before promotion.');
      if(inv?.outOfStock>0)lines.push('Check restock dates for '+inv.outOfStock+' unavailable products.');
      if(!inv||inv.status==='partial'||inv.unknown>0)lines.push('Some inventory is unverified.');
      if(!summary.supplierVerified)lines.push('Confirm supplier availability and delivery cost before advertising.');
     }
    }
   }
   if(allowed(actor,'tasks')){
    const open=((await read('tasks')).items||[]).filter(x=>x.status==='open');
    if(open.length)lines.push('Next shared task — '+open[0].text);
   }
   if(allowed(actor,'finance')){
    const pending=((await read('finance')).expenses||[]).filter(x=>x.status==='requested');
    if(pending.length)lines.push(pending.length+' expense requests await owner approval.');
   }
   reply=lines.join(' ')||'No immediate action found in the DriveNest records available to you.';
  }
  else if(/\b(?:profit|revenue|expenses|sales|distribution|split)\b/i.test(text)){const p=profit(await read('finance'));reply='DriveNest recorded net distributable profit: $'+(p.distributable/100).toFixed(2)+'. Tommie: $'+(p.tommie/100).toFixed(2)+', Christian: $'+(p.christian/100).toFixed(2)+'. These are calculations only, not transfers.'}
  else if(/\b(?:product research|supplier research|sourc(?:e|ing))\b/i.test(text)){need(actor,'research');reply='Check the exact product and supplier, US stock, delivery quote, landed cost, tracking and return terms. Save verified evidence in Product Research. Do not purchase until approved.'}
  else if(/\b(?:marketing|video|social|promotion|advertis)/i.test(text)){need(actor,'marketing');reply='Draft: Show the diagnostic tool in use, explain one practical benefit, include a real product shot and storefront link, then check stock, price and claims. Save the draft for review before publication.'}
  else {if(/\b(?:orders?|shipping|fulfill(?:ment|ed)?|deliver(?:y|ies))\b/i.test(text))need(actor,'orders');if(/\b(?:stock|inventory|products?|scanner|oversell)\b/i.test(text))need(actor,'products');if(/\b(?:customers?)\b/i.test(text))need(actor,'customers');const summary=await loadSummary(env,fetchImpl,now());if(!allowed(actor,'orders')){summary.openOrders=null;summary.unfulfilled=null;summary.paidAwaitingFulfillment=null}if(!allowed(actor,'products'))summary.inventory=null;reply=memberReply(text,summary);
   if(summary.connection!=='verified'&&/^DriveNest (?:Shopify|inventory|:)|^DriveNest:/i.test(reply)){
    reply=snapshotReply(await storeSnapshot(actor,env,fetchImpl,now),text)||reply;
   }
  }
  await mutate('chat',d=>push(d,'items',entry(actor,{text,reply})));return {reply}
 }
 throw err('Unsupported operation');
}
// Explicit read-only requests, fixed store hosts and fixed field projections. No credentials in responses.
export async function shopifyRead(resource,actor,env,fetchImpl=fetch){
 if(!['orders','products','customers'].includes(resource))throw err('Unsupported Shopify resource');need(actor,resource);
 const host=String(env.SHOPIFY_STORE_DOMAIN||driveNestHost).toLowerCase().trim();
 const unavailable={status:'not_connected',items:[],reason:'DriveNest Shopify read connection not verified.'};
 if(!validShop(host))return unavailable;
 let token=env.SHOPIFY_ADMIN_TOKEN?.trim();
 if(!token){
  const db=supabaseCredentials(env);
  if(!db)return unavailable;
  try{
   const saved=await createSupabaseStore({...db,fetchImpl,readCacheMs:0}).readSelected('', ['vault.shopifyToken']);
   token=saved.vault?.shopifyToken?.trim();
  }catch{return unavailable}
 }
 if(!token)return unavailable;
 const fields={orders:'name,financial_status,fulfillment_status,total_price,currency,created_at',products:'title,status,variants',customers:'first_name,last_name,email,orders_count'}[resource];
 try{
  const r=await fetchImpl('https://'+host+'/admin/api/'+driveNestApi+'/'+resource+'.json?limit=20&fields='+encodeURIComponent(fields),{headers:{'X-Shopify-Access-Token':token,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!r.ok)return {status:'unavailable',items:[],reason:'Shopify read permissions or connection unavailable.'};
  const b=await r.json();if(!Array.isArray(b[resource]))throw Error();
  const safe=v=>typeof v==='string'?v.slice(0,160):'';
  const items=b[resource].slice(0,20).map(x=>resource==='orders'?{order:safe(x.name),payment:safe(x.financial_status),fulfillment:safe(x.fulfillment_status),total:safe(x.total_price),currency:safe(x.currency)}:resource==='products'?{title:safe(x.title),status:safe(x.status),firstVariantPrice:safe(x.variants?.[0]?.price),inventory:variantStatus(x.variants)}:{name:(safe(x.first_name)+' '+safe(x.last_name)).trim(),email:safe(x.email),orders:Number.isSafeInteger(x.orders_count)?x.orders_count:null});
  return {status:b[resource].length>=20||r.headers.get('link')?'partial':'complete',items};
 }catch{return {status:'unavailable',items:[],reason:'Shopify data unavailable.'}}
}
export async function handleDriveNestOperations(request,identity,{env=process.env,fetchImpl=fetch,now=Date.now,store}={}){
 try{
  if(!identity||!([OWNER_ID,DRIVENEST_MEMBER_ID].includes(identity.userId)))return json({error:'Access denied'},403);
  const url=new URL(request.url),path=url.pathname,method=request.method.toUpperCase();
  const db=store||createWorkspaceStore(env,fetchImpl),actor=await db.member(identity.userId);
  if(!actor?.active||actor.user_id!==identity.userId||actor.role!==identity.role)return json({error:'DriveNest access unavailable'},403);
  if(['/jarvis','/jarvis/','/jarvis/index.html','/jarvis/drivenest'].includes(path)&&['GET','HEAD'].includes(method)){
   const {html,hash}=operationsPage(actor.role);
   return new Response(method==='HEAD'?null:html,{headers:{...headers,'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; script-src 'sha256-"+hash+"'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
  }
  if(path==='/jarvis/api/session'&&method==='GET')return json({authenticated:true,product:'jarvis',role:actor.role,business:'DriveNest'});
  if(path==='/jarvis/api/drivenest-workspace'&&method==='GET')return json(await getData(db,actor));
  if(path==='/jarvis/api/drivenest-workspace/shopify'&&method==='GET'){
   const resource=url.searchParams.get('resource'),live=await shopifyRead(resource,actor,env,fetchImpl);
   if(resource==='customers'||!['not_connected','unavailable'].includes(live.status))return json(live);
   const dated=await storeSnapshot(actor,env,fetchImpl,now,resource);
   if(!dated)return json(live);
   if(resource==='products'&&dated.items)return json({status:'snapshot',asOf:dated.asOf,items:dated.items,active:dated.active,stocked:dated.stocked});
   if(resource==='orders'&&dated.open!==undefined)return json({status:'snapshot',asOf:dated.asOf,items:[{openOrders:dated.open,...(dated.value?{openValueUSD:dated.value}:{})}]});
   return json(live);
  }
  if(path==='/jarvis/api/drivenest-workspace'&&method==='POST'){
   if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)return json({error:'Access denied'},403);
   if(!request.headers.get('content-type')?.startsWith('application/json'))throw err('JSON required');
   const raw=await request.text();if(raw.length>6000)throw err('Request too long');
   let body;try{body=JSON.parse(raw)}catch{throw err('Invalid request')}
   return json(await performOperation(db,actor,body,{env,fetchImpl,now}));
  }
  return json({error:'This workspace only permits DriveNest access.'},403);
 }catch(e){return json({error:e.status?e.message:'DriveNest operation unavailable'},e.status||503)}
}
