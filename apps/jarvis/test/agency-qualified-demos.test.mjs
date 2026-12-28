import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareAgencyDemos} from '../lib/planner.mjs';
import {salesStatus} from '../lib/salesDesk.mjs';
import {agencyIdentity} from '../lib/agency-followup.mjs';
const now=new Date('2026-12-27T19:00:00Z');
const lead=(i,opts={})=>({id:'aaaaaaaa-aaaa-4aaa-8aaa-'+String(i).padStart(12,'0'),name:'Example business '+i,business:'website-agency',stage:'discovered',email:'lead'+i+'@example.com',sourceUrl:'https://www.openstreetmap.org/node/'+i,evidence:'No website matched the public business listing.',...opts});
test('daily concept preparation picks eligible email prospects, preserves prior drafts and excludes unsafe candidates',()=>{
 const s={leads:[lead(1,{email:''}),lead(2,{name:'Atlanta Auto Diesel'}),lead(3,{contacted:true}),lead(4),lead(5,{email:'duplicate@example.com'}),lead(6,{email:'duplicate@example.com'}),lead(7,{evidence:'The page matches the name and address.'}),lead(8,{evidence:'Website is unfinished. The page matches the name and phone.'}),lead(9),lead(10)],inbox:[{optOut:true,senderKey:agencyIdentity('lead4@example.com')}],drafts:[{id:'unrelated',leadId:lead(9).id,kind:'offer',body:'Existing offer'}],salesOutreach:{[lead(10).id]:{email:'lead10@example.com',status:'unknown'}}};
 const report=salesStatus(s);assert.deepEqual(report.pipeline,{eligibleUnprepared:2,eligiblePrepared:0});
 assert.deepEqual(prepareAgencyDemos(s,now,1),['Example business 9']);
 assert.deepEqual(prepareAgencyDemos(s,now,3),['Example business 8']);
 assert.deepEqual(prepareAgencyDemos(s,now,3),[]);
 assert.equal(s.drafts[0].body,'Existing offer');assert.equal(s.previews.length,2);assert(s.previews.every(p=>p.id!=='unrelated'));
 assert.deepEqual(salesStatus(s).pipeline,{eligibleUnprepared:0,eligiblePrepared:2});
 assert.equal(salesStatus(s).mail.ready,false);
 assert(s.drafts.every(d=>d.kind==='offer'||d.externalAction==='not_performed'));
});
test('previously checked lead with a concept cannot be approved for outreach',()=>{
 const l=lead(11,{stage:'checked'});
 const s={leads:[l],previews:[{id:lead(12).id,leadId:l.id,prospect:l.name}]};
 assert.ok(salesStatus(s).leads[0].blocked);assert.equal(salesStatus(s).pipeline.eligiblePrepared,0);
});
