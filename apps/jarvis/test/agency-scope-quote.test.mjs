import test from 'node:test';import assert from 'node:assert/strict';import {agencyScopeEstimate,agencyReplyIntent,prepareAgencyFollowup} from '../lib/agency-followup.mjs';import {ingestAgencyReply} from '../lib/operator.mjs';
test('clear informational and inquiry form scopes use approved price range and half deposit',()=>{
 for(const [scope,total] of [['Can you quote a one-page informational website with no contact form?',250],['Can you quote a one-page website with contact form?',500]]){
  const intent=agencyReplyIntent(scope);assert.equal(intent.kind,'quote');const q=agencyScopeEstimate(intent.kind,intent.text);assert.equal(q.total,total);assert.equal(q.deposit,total/2);assert.equal(q.status,'proposed');assert.match(prepareAgencyFollowup(intent.kind,intent.text),/after written acceptance/);
 }
});
test('ambiguous, complex, opted-out, and payment claims never produce a binding estimate',()=>{
 for(const [kind,body] of [['quote','How much for a website?'],['quote','Quote a one-page website with checkout and a contact form'],['quote','Not a one-page brochure'],['opt-out','One-page brochure'],['acceptance','I accept your $500 quote. One-page contact form.']])assert.equal(agencyScopeEstimate(kind,body),null);
 assert.match(prepareAgencyFollowup('quote','What is the cost?'),/\$250 to \$500/);
});
test('ingested specific request persists only an unsent proposed quote and cannot be duplicated or counted as payment',()=>{
 const state={};const event={messageId:'reply-quote-0001',threadId:'thread-quote-0001',senderEmail:'synthetic@example.net',from:'Synthetic Shop',text:'Can you quote a one-page website with contact form?',replyBody:'Can you quote a one-page website with contact form?'};
 const result=ingestAgencyReply(state,event);assert.equal(result.draft.estimate.total,500);assert.equal(result.draft.status,'needs-christian');assert.equal(result.draft.externalAction,'not_performed');assert.equal(state.leads,undefined);
 assert.equal(ingestAgencyReply(state,event).duplicate,true);assert.equal(state.drafts.length,1);
 const opt=ingestAgencyReply(state,{...event,messageId:'reply-quote-0002',text:'Unsubscribe',replyBody:'Unsubscribe'});assert.equal(opt.draft,null);assert.equal(state.drafts[0].status,'rejected');
});
