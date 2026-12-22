import test from 'node:test';
import assert from 'node:assert/strict';
import {businessOps} from '../lib/business-ops.mjs';
import {proposePlan} from '../lib/plan-tool.mjs';
const now=new Date('2026-12-22T12:00:00Z');
const make=(orders=0)=>({
 settings:{proactiveSourcesAt:now.toISOString(),sources:{drivenest:{connected:true,orderReadStatus:'complete',unfulfilled:orders},buxme:{connected:true,subscriptions:2}}},
 drafts:[{business:'website-agency',status:'needs-christian',messageId:'reply-1'},{business:'website-agency',status:'needs-christian',messageId:'reply-1'},{business:'website-agency',status:'needs-christian',messageId:'reply-optout'},{business:'website-agency',status:'needs-christian',messageId:'orphan'}],
 inbox:[{business:'website-agency',messageId:'reply-1',interested:true,from:'private@example.com',text:'private text'},{business:'website-agency',messageId:'reply-optout',interested:true,optOut:true}]
});
test('real saved interested replies outrank cold leads, deduplicate and never expose contact data',()=>{
 const r=businessOps(make(),{},now);assert.equal(r.nextPriority,'Vexora Digital');const v=r.workflows[1];assert.equal(v.status,'Review prospect replies');assert.match(v.evidence,/1 distinct/);assert.equal(v.plan.objective,'Review existing Vexora prospect replies');assert(!JSON.stringify(r).includes('private@example.com'));assert(!JSON.stringify(r).includes('private text'));assert.equal(proposePlan(v.plan).executed,false);assert.equal(r.modelCalls,0);assert.equal(r.externalActions,false);
});
test('confirmed unfulfilled orders take precedence but stale or partial evidence never does',()=>{
 const s=make(2),r=businessOps(s,{},now);assert.equal(r.nextPriority,'DriveNest');assert.equal(r.workflows[2].status,'Review unfulfilled orders');assert.equal(proposePlan(r.workflows[2].plan).executed,false);
 s.settings.sources.drivenest.orderReadStatus='partial';assert.equal(businessOps(s,{},now).nextPriority,'Vexora Digital');s.settings.sources.drivenest.orderReadStatus='complete';assert.equal(businessOps(s,{},new Date(+now+3600001)).nextPriority,'Vexora Digital');
});
test('orphan and excluded replies do not create sales work',()=>{
 const s=make();s.inbox[0].excluded=true;const r=businessOps(s,{},now);assert.notEqual(r.workflows[1].status,'Review prospect replies');assert.equal(r.nextPriority,'Buxme');
});
test('later recorded opt-out suppresses the earlier interested reply',()=>{
 const s=make();s.inbox.push({business:'website-agency',messageId:'later-optout',from:'Prospect <private@example.com>',optOut:true});assert.notEqual(businessOps(s,{},now).workflows[1].status,'Review prospect replies');
});
