import test from 'node:test';
import assert from 'node:assert/strict';
import { agencyIdentity, agencyReplyIntent, prepareAgencyFollowup } from '../lib/agency-followup.mjs';

test('rejects decline, opt-out and automated text even if original proposal contains keywords',()=>{
  for(const [body,kind] of [
   ["Re: website quote\nNo thanks, not interested.\n> We offer a website", 'declined'],
   ["Please remove me.\nOn Monday someone wrote:\nYes we accept", 'opt-out'],
   ["Automatic reply: out of office. Back next week.", 'automatic'],
   ["Re: website offer\nThanks for your email.\n> Would you like a quote?", 'unknown']
  ]) { assert.equal(agencyReplyIntent(body).kind,kind); assert.equal(prepareAgencyFollowup(kind),null); }
});
test('genuine requests obtain tailored email-only drafts with no promises of sale',()=>{
  for(const [body,kind] of [
   ["Yes, we are interested in a new website. What is the quote?",'quote'],
   ["Thursday works for a call.",'meeting'],
   ["We accept the quote and the deposit is sent.",'acceptance'],
   ["We accept if you can do 15 percent off.",'negotiation'],
   ["We are interested in a website.",'interested']
  ]) { assert.equal(agencyReplyIntent(body).kind,kind); assert.match(prepareAgencyFollowup(kind),/email/i); }
});
test('canonical sender identity is stable, hashed and does not invent an address',()=>{
  const key=agencyIdentity('Northline Dental <Owner@northline.example>');
  assert.match(key,/^[a-f0-9]{64}$/);
  assert.equal(key,agencyIdentity('owner@northline.example'));
  assert.equal(agencyIdentity('Northline Dental'),'');
});

test('ingestion persists exact message and thread identity, suppresses earlier drafts on opt-out',async()=>{
  const {ingestAgencyReply}=await import('../lib/operator.mjs');
  const state={};
  const event={messageId:'reply-12345',threadId:'thread-12345',from:'Northline Dental',senderEmail:'owner@example.com',text:'Re: website quote\nCan you send a quote?',replyBody:'Can you send a quote?'};
  const first=ingestAgencyReply(state,event);
  assert.equal(first.draft.threadId,event.threadId);
  assert.equal(first.draft.intent,'quote');
  assert.equal(first.item.senderKey,agencyIdentity(event.senderEmail));
  assert.equal(ingestAgencyReply(state,event).duplicate,true);
  const stop=ingestAgencyReply(state,{...event,messageId:'reply-12346',from:'Northline alternate name',replyBody:'Unsubscribe me.'});
  assert.equal(stop.draft,null);
  assert.equal(state.drafts[0].status,'rejected');
  const repeated=ingestAgencyReply(state,{...event,messageId:'reply-12347'});
  assert.equal(repeated.draft,null);
  assert.equal(state.drafts.length,1);
});
