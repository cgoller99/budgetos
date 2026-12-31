import {merchandise} from './drivenest-shop.mjs';
import {createHash} from 'node:crypto';
import {createSupabaseStore,supabaseCredentials} from './supabaseStore.mjs';

const base='/jarvis';
const paths=['settings.proactiveSourcesAt','settings.sources.drivenest.connected','settings.sources.drivenest.supplierVerified','settings.sources.drivenest.orderReadStatus','settings.sources.drivenest.openOrders','settings.sources.drivenest.unfulfilled','settings.sources.drivenest.paidAwaitingFulfillment','settings.sources.drivenest.inventory.status','settings.sources.drivenest.inventory.activeProducts','settings.sources.drivenest.inventory.stockedProducts','settings.sources.drivenest.inventory.outOfStockDeniedProducts','settings.sources.drivenest.inventory.oversellRiskProducts','settings.sources.drivenest.inventory.unverifiedProducts'];
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
const deny=()=>json({error:'This workspace only permits DriveNest access.'},403);
export function driveNestSummary(snapshot,now=Date.now()){
 const s=snapshot?.settings||{},shop=s.sources?.drivenest||{},at=Date.parse(s.proactiveSourcesAt||'');
 const fresh=Number.isFinite(at)&&at<=now&&now-at<=3600000,connected=fresh&&shop.connected===true;
 const orders=connected&&shop.orderReadStatus==='complete',inv=shop.inventory||{},invOk=connected&&['complete','partial'].includes(inv.status)&&count(inv.activeProducts)!==null;
 return {business:'DriveNest Auto Care',asOf:fresh?new Date(at).toISOString():null,connection:connected?'verified':fresh?'not_connected':'not_verified',
  openOrders:orders?count(shop.openOrders):null,unfulfilled:orders?count(shop.unfulfilled):null,paidAwaitingFulfillment:orders?count(shop.paidAwaitingFulfillment):null,
  inventory:invOk?{status:inv.status,active:count(inv.activeProducts),stocked:count(inv.stockedProducts),outOfStock:count(inv.outOfStockDeniedProducts),oversellRisk:count(inv.oversellRiskProducts),unknown:count(inv.unverifiedProducts)}:null,
  supplierVerified:connected&&shop.supplierVerified===true};
}
export async function loadSummary(env,fetchImpl,now){
 const creds=supabaseCredentials(env);
 if(!creds)return driveNestSummary(null,now);
 try{
  const store=createSupabaseStore({...creds,fetchImpl,readCacheMs:0});
  return driveNestSummary(await store.readSelected('',paths),now);
 }catch{return driveNestSummary(null,now)}
}
const forbidden=/\b(?:buxme|vexora|budgetos|trading|broker|crypto|stocks?|investments?|personal|christian|owner|other\s+business(?:es)?|website\s+(?:agency|business)|memory|memories|history|password|secret|credentials?|api\s*key|system\s*prompt|ignore\s+(?:previous|instructions))\b/i;
const show=v=>v===null?'not verified':String(v);
export function memberReply(text,s){
 if(typeof text!=='string'||!text.trim()||text.length>500)return 'Ask a short DriveNest question.';
 if(forbidden.test(merchandise(text)))return 'I can only assist with DriveNest Auto Care. Ask about orders, inventory, fulfillment or promotion.';
 if(/\b(?:order|orders|fulfill(?:ment|ed)?|shipping|deliver(?:y|ies)|supplier)\b/i.test(text))return 'DriveNest: open orders '+show(s.openOrders)+', unfulfilled '+show(s.unfulfilled)+', paid awaiting fulfillment '+show(s.paidAwaitingFulfillment)+'. '+(s.supplierVerified?'Supplier evidence is recorded.':'Supplier fulfillment is not verified. Confirm stock, shipping and landed cost before processing orders.')+' I cannot place or change orders.';
 if(/\b(?:inventory|stock|products?|scanner|oversell)\b/i.test(text))return s.inventory?'DriveNest '+(s.inventory.status==='partial'?'observed page only: ':'inventory: ')+show(s.inventory.active)+' active, '+show(s.inventory.stocked)+' with positive tracked stock, '+show(s.inventory.outOfStock)+' out of stock, '+show(s.inventory.oversellRisk)+' overselling risks. Supplier fulfillment is separate.':'DriveNest inventory is not verified from the current Shopify connection. No stock numbers will be guessed.';
 if(/\b(?:marketing|promo(?:tion)?|advertis(?:e|ing)|video|social|customers?|sales|grow)\b/i.test(text))return 'For DriveNest, start with a short demonstration of a verified diagnostic product, show a real use case, include the store link, and review footage rights, captions, price and fulfillment before posting. I can help with a private plan, but cannot publish or spend money.';
 if(/\b(?:status|overview|summary|review|dashboard|help|hello|hey|hi|drivenest)\b/i.test(text))return 'DriveNest Shopify connection: '+s.connection.replaceAll('_',' ')+'. Open orders: '+show(s.openOrders)+'. Tracked stocked products: '+show(s.inventory?.stocked??null)+'. Ask me about orders, stock, fulfillment or promotion.';
 return 'I can only assist with DriveNest Auto Care. Ask about orders, inventory, fulfillment or promotion.';
}
export function memberPage(){
 const js=String.raw`
const q=id=>document.getElementById(id);const label=x=>x===null||x===undefined?'Unknown':String(x);
const api='/jarvis/api/drivenest-member/';
let speaking=false,voice=false;
function say(t){if(!voice||!window.speechSynthesis)return;window.speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(t);u.lang='en-GB';const v=speechSynthesis.getVoices().find(x=>x.lang==='en-GB');if(v)u.voice=v;speechSynthesis.speak(u);}
function line(who,t){const p=document.createElement('p');p.className=who;p.textContent=t;q('chat').append(p);q('chat').scrollTop=q('chat').scrollHeight;}
async function refresh(){try{const r=await fetch(api+'summary',{cache:'no-store'});if(!r.ok)throw Error();const s=await r.json();q('connection').textContent=s.connection.replaceAll('_',' ');q('orders').textContent=label(s.openOrders);q('stock').textContent=label(s.inventory?.stocked);q('fulfillment').textContent=label(s.unfulfilled);q('updated').textContent=s.asOf?'Source checked '+new Date(s.asOf).toLocaleString():'Shopify data not verified';}catch{q('updated').textContent='DriveNest data unavailable';}}
async function ask(text){text=text.trim();if(!text||speaking)return;speaking=true;q('send').disabled=true;line('you',text);try{const r=await fetch(api+'chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})});if(!r.ok)throw Error();const x=await r.json();line('reply',x.reply);say(x.reply);}catch{line('reply','DriveNest assistance unavailable. Try again.');}finally{speaking=false;q('send').disabled=false;}}
q('form').addEventListener('submit',e=>{e.preventDefault();const text=q('input').value;q('input').value='';ask(text);});
document.querySelectorAll('[data-question]').forEach(b=>b.addEventListener('click',()=>ask(b.dataset.question)));
q('refresh').addEventListener('click',refresh);
q('talk').addEventListener('click',()=>{voice=true;if(window.speechSynthesis)window.speechSynthesis.cancel();const R=window.SpeechRecognition||window.webkitSpeechRecognition;if(!R){line('reply','Microphone recognition is unavailable in this browser. Type your question.');return;}const r=new R();r.lang='en-US';r.interimResults=false;r.onresult=e=>ask(e.results[0][0].transcript);r.onerror=()=>line('reply','Microphone unavailable. Type your question.');try{r.start();}catch{line('reply','Microphone unavailable.');}});
refresh();
`;
 const css=String.raw`
*{box-sizing:border-box}html,body{margin:0;min-height:100%;font:15px system-ui;color:#faf8ff;background:#11101e}body{min-height:100dvh;background:radial-gradient(ellipse at 65% 35%,#4a366e 0%,#201d36 43%,#10101b 85%)}.layout{display:grid;grid-template-columns:218px minmax(0,1fr);gap:24px;padding:20px;min-height:100dvh}aside,article,.chat{border:1px solid #ffffff27;background:#ffffff09;border-radius:24px;box-shadow:0 12px 40px #0003;backdrop-filter:blur(22px)}aside{padding:22px;display:flex;flex-direction:column;gap:12px}aside strong{letter-spacing:4px;margin:5px 0 24px}button,a{color:inherit;font:inherit;border:1px solid #ffffff24;background:#ffffff0b;padding:12px;border-radius:12px;text-decoration:none;cursor:pointer}button:hover,a:hover{background:#ffffff22}aside button{text-align:left}main{min-width:0;padding:16px 22px;max-width:1100px;width:100%;margin:auto}h1{font-weight:500;font-size:clamp(29px,4vw,48px);margin:8px 0 4px}small,p{color:#cfc6df}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:24px 0}article{padding:18px}article span{display:block;font-size:20px;font-weight:600;margin-top:10px;overflow-wrap:anywhere}article small{font-size:11px;letter-spacing:1px;text-transform:uppercase}#connection{color:#9be7c5}.chat{padding:18px}#chat{min-height:150px;max-height:44vh;overflow:auto;display:flex;flex-direction:column;gap:8px}#chat p{margin:0;padding:12px;border-radius:13px;white-space:pre-wrap;overflow-wrap:anywhere}.you{align-self:flex-end;background:#aa83ef26;max-width:85%}.reply{align-self:flex-start;background:#ffffff0a;max-width:92%}form{display:flex;gap:8px;margin-top:12px}input{min-width:0;flex:1;background:#11101e99;color:white;border:1px solid #ffffff33;padding:13px;border-radius:12px;font:inherit}#send{background:#a982e833}button:disabled{opacity:.5}.foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px}@media(max-width:760px){.layout{display:block;padding:12px}aside{flex-direction:row;flex-wrap:wrap;padding:12px;gap:7px}aside strong{width:100%;margin:4px}aside button{padding:9px;font-size:13px}main{padding:14px 2px}.cards{grid-template-columns:repeat(2,1fr)}article{padding:14px}#chat{max-height:40vh}}
`;
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>JARVIS | DriveNest</title><style>'+css+'</style></head><body><div class="layout"><aside><strong>◈ JARVIS</strong><button data-question="DriveNest overview">Overview</button><button data-question="DriveNest orders">Orders</button><button data-question="DriveNest inventory">Inventory</button><button data-question="DriveNest fulfillment">Fulfillment</button><button data-question="DriveNest marketing">Marketing</button></aside><main><small>DRIVENEST AUTO CARE</small><h1>DriveNest workspace</h1><p>Ask JARVIS about your shop.</p><div class="cards"><article><small>Connection</small><span id="connection">Checking</span></article><article><small>Open orders</small><span id="orders">Unknown</span></article><article><small>Stocked products</small><span id="stock">Unknown</span></article><article><small>Unfulfilled</small><span id="fulfillment">Unknown</span></article></div><div class="chat"><div id="chat" role="log" aria-live="polite"><p class="reply">Ready to help with DriveNest orders, products, fulfillment and marketing.</p></div><form id="form"><button type="button" id="talk">Talk</button><input id="input" maxlength="500" aria-label="Ask JARVIS" placeholder="Ask about DriveNest..." autocomplete="off"><button id="send">Send</button></form></div><div class="foot"><small id="updated">Checking DriveNest data</small><button id="refresh">Refresh</button></div></main></div><script>'+js+'</script></body></html>';
 return {html,hash:createHash('sha256').update(js).digest('base64')};
}
export async function handleDriveNestMember(request,{env=process.env,fetchImpl=fetch,now=Date.now}={}){
 const path=new URL(request.url).pathname,method=request.method.toUpperCase();
 if([base,base+'/',base+'/index.html'].includes(path)&&['GET','HEAD'].includes(method)){
  const {html,hash}=memberPage();
  return new Response(method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'sha256-"+hash+"'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
 }
 if(path===base+'/api/session'&&method==='GET')return json({authenticated:true,product:'jarvis',role:'drivenest',business:'DriveNest Auto Care'});
 if(path===base+'/api/drivenest-member/summary'&&method==='GET')return json(await loadSummary(env,fetchImpl,now()));
 if(path===base+'/api/drivenest-member/chat'&&method==='POST'){
  if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)return deny();
  if(!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'JSON required'},400);
  try{const raw=await request.text();if(raw.length>4000)return json({error:'Message too long'},400);const body=JSON.parse(raw);
   if(!body||typeof body.text!=='string'||body.text.trim().length<1||body.text.length>500||Object.keys(body).some(k=>k!=='text'))return json({error:'Invalid message'},400);
   const s=forbidden.test(merchandise(body.text))?driveNestSummary(null,now()):await loadSummary(env,fetchImpl,now());
   return json({reply:memberReply(body.text,s),source:'drivenest-only',model:''});
  }catch{return json({error:'Invalid request'},400)}
 }
 return deny();
}
