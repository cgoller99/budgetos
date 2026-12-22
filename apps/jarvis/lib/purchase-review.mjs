import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
const digest=(owner,id,expires,quote)=>createHash('sha256').update(JSON.stringify(['purchase-review-v1',owner,id,expires,quote])).digest('hex');
function text(v,max){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f]/.test(v))throw Error('Invalid quote');return v.trim()}
export function validateQuote(q){
 if(!q||typeof q!=='object')throw Error('Invalid quote');
 const url=new URL(text(q.url,1000));if(url.protocol!=='https:'||url.username||url.password||!url.hostname.includes('.')||url.hostname.endsWith('.local'))throw Error('Use a public HTTPS product link');
 const host=url.hostname.toLowerCase().replace(/\.$/,'');if(isIP(host.replace(/^\[|\]$/g,''))||host.endsWith('.internal')||host.endsWith('.localhost')||url.port)throw Error('Use a public merchant hostname');
 const item=text(q.item,200),seller=text(q.seller,100);
 const quantity=q.quantity,cents=q.totalCents,limit=q.limitCents;
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000)throw Error('Invalid quantity');
 for(const k of url.searchParams.keys())if(/token|password|secret|auth|session|key/i.test(k))throw Error('Remove sensitive URL parameters');
 url.hash='';
 if(!Number.isSafeInteger(cents)||!Number.isSafeInteger(limit)||cents<1||limit<1||cents>limit||limit>10000000)throw Error('Invalid total or spending limit');
 const quote={item,seller,quantity,url:url.href,totalCents:cents,limitCents:limit,currency:'USD',terms:'One-time purchase only; owner-entered total including shipping and tax; not merchant-verified'};
 if(q.breakdown!==undefined){const b=q.breakdown;if(!b||Object.keys(b).sort().join(',')!=='shippingCents,taxCents,unitCents'||!Number.isSafeInteger(b.unitCents)||b.unitCents<1||!Number.isSafeInteger(b.shippingCents)||b.shippingCents<0||!Number.isSafeInteger(b.taxCents)||b.taxCents<0||b.unitCents*quantity+b.shippingCents+b.taxCents!==cents)throw Error('Price breakdown mismatch');quote.breakdown={unitCents:b.unitCents,shippingCents:b.shippingCents,taxCents:b.taxCents}}
 return quote;
}
export function makePurchaseReview(owner,quote,now=Date.now()){
 const id=randomBytes(16).toString('hex'),expires=now+15*60*1000,q=validateQuote(quote);
 return {id,owner,expires,quote:q,receipt:digest(owner,id,expires,q),status:'proposed'};
}
export function approvePurchaseReview(owner,row,receipt,now=Date.now()){
 if(!row||row.owner!==owner||row.status!=='proposed'||row.expires<=now||typeof receipt!=='string'||!/^[a-f0-9]{64}$/.test(receipt))throw Error('Proposal unavailable');
 const expected=digest(owner,row.id,row.expires,validateQuote(row.quote));
 if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(receipt,'hex')))throw Error('Proposal changed');
 return {...row,status:'approved-no-checkout',approvedAt:now};
}
export async function purchaseReview({request,access,store,day,json,readJson}){
 if(access?.buxme!=='required'||!access.userId)return json({error:'Owner access required'},403);
 const owner=access.userId,view=({owner:_,...r})=>r;
 if(request.method==='GET'){const s=await store.read(day);return json({checkoutConnected:false,reviews:(s.settings.purchaseReviews||[]).filter(x=>x.owner===owner).map(view)})}
 if(request.method!=='POST')return json({},405);
 if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({},415);
 const b=await readJson(request);let proposal;
 if(b?.action==='propose'){try{proposal=makePurchaseReview(owner,b.quote)}catch{return json({error:'Invalid quote or spending limit'},400)}}
 else if(!['approve','cancel'].includes(b?.action)||typeof b.id!=='string')return json({error:'Unsupported action'},400);
 try{const saved=await store.update(day,s=>{const rows=s.settings.purchaseReviews??=[];if(proposal){if(rows.length>=100)throw Error('Review capacity');rows.push(proposal)}else{const row=rows.find(x=>x.id===b.id&&x.owner===owner);if(b.action==='cancel'){if(!row||!['proposed','approved-no-checkout'].includes(row.status)||row.receipt!==b.receipt)throw Error('Review unavailable');row.status='cancelled';row.cancelledAt=Date.now()}else Object.assign(row,approvePurchaseReview(owner,row,b.receipt))}});
 const row=saved.settings.purchaseReviews.find(x=>x.id===(proposal?.id||b.id)&&x.owner===owner);return json({review:view(row),checkoutConnected:false,orderPlaced:false})
 }catch{return json({error:'Review unavailable or already approved',orderPlaced:false},409)}
}
