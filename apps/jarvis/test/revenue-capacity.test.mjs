import test from 'node:test';
import assert from 'node:assert/strict';
import {applyDiscovery,searchBusinesses} from '../lib/discover.mjs';
const now=new Date('2026-12-22T20:00:00Z');
const prospect=(n)=>({name:'Local business '+n,sourceId:'node/'+n,sourceUrl:'https://www.openstreetmap.org/node/'+n,industry:'dental',evidence:'No website matched Local business '+n+' at 1 Main Street.',email:'public'+n+'@example.net'});
test('200 checked listings cannot prevent real prospective customers from entering the pipeline',()=>{
 const state={leads:Array.from({length:200},(_,i)=>({...prospect(i+1),id:'old-'+i,business:'website-agency',stage:'checked',contacted:false,evidence:'Website verified'})),drafts:[]};
 const old=structuredClone(state.leads);
 applyDiscovery(state,{checked:[],prospects:[prospect(201),prospect(202)],scanned:2,industry:'dental'}, {area:'Georgia',now});
 assert.equal(state.leads.length,202);assert.deepEqual(state.leads.slice(0,200),old);assert.equal(state.leads.filter(l=>l.stage==='discovered').length,2);
 assert.equal(state.drafts.length,2);
});
test('fresh no-site evidence promotes an uncontacted checked listing but never a historical contacted one',()=>{
 const state={leads:[{...prospect(1),id:'one',business:'website-agency',stage:'checked',contacted:false},{...prospect(2),id:'two',business:'website-agency',stage:'checked',contacted:true}],drafts:[]};
 const found={checked:[],prospects:[prospect(1),prospect(2)],scanned:2,industry:'dental'};
 applyDiscovery(state,found,{area:'Georgia',now});applyDiscovery(state,found,{area:'Georgia',now});
 assert.equal(state.leads.length,2);assert.equal(state.leads[0].stage,'discovered');assert.equal(state.leads[0].id,'one');assert.equal(state.leads[1].contacted,true);assert.equal(state.leads[1].stage,'checked');assert.equal(state.drafts.length,0); // prior fixture intentionally has no source
});
test('qualified pipeline processes contactable no-site prospects before speculative records',()=>{
 const state={leads:[],drafts:[]};const uncontactable=Array.from({length:6},(_,i)=>({...prospect(i+1),email:''}));
 applyDiscovery(state,{checked:[],prospects:[...uncontactable,prospect(99)],scanned:7,industry:'dental'},{area:'Georgia',now});
 assert.equal(state.leads[0].sourceId,'node/99');assert.equal(state.leads.length,5);
});
