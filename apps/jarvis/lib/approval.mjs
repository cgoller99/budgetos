import {createHash,timingSafeEqual} from 'node:crypto';
import {proposePlan} from './plan-tool.mjs';

// JSONB may re-order every object's keys. Bind the exact semantic structure,
// preserving array/dependency order, independently of serialization order.
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const planDigest=plan=>hash(canonical(proposePlan(plan).plan));
export function proposalEnvelope(owner,plan,nonce,expires){
 if(typeof owner!=='string'||!owner||!Number.isSafeInteger(expires)||!/^[a-f0-9]{32}$/.test(nonce))throw Error('Invalid proposal context');
 const validated=canonical(proposePlan(plan).plan);
 return {plan:validated,nonce,expires,bindingVersion:2,receipt:hash(['delegation-v2',owner,nonce,expires,validated])};
}
export function bindingMatches(owner,plan,nonce,expires,receipt,version){
 try{
  if(typeof receipt!=='string'||!/^[a-f0-9]{64}$/.test(receipt))return false;
  // Legacy receipts retain their old verification rule; never upgrade them silently.
  if(version!==undefined&&version!==2)return false;
  const expected=version===2?proposalEnvelope(owner,plan,nonce,expires).receipt:hash(['delegation-v1',owner,nonce,expires,proposePlan(plan).plan]);
  return timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(receipt,'hex'));
 }catch{return false}
}
export function approveStored(authenticatedOwner,stored,presented,now){
 if(!authenticatedOwner||stored.owner!==authenticatedOwner)throw Error('Wrong owner');
 if(stored.expires<=now||stored.status!=='proposed')throw Error('Proposal unavailable');
 if(stored.bindingVersion!==2||presented!==stored.receipt||!bindingMatches(authenticatedOwner,stored.plan,stored.nonce,stored.expires,presented,stored.bindingVersion))throw Error('Proposal changed; cancel and prepare it again');
 return {...stored,status:'approved',approvedAt:now};
}

