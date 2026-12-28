import test from 'node:test';
import assert from 'node:assert/strict';
import {readShopify,rememberSources} from '../lib/sources.mjs';
import {businessOps} from '../lib/business-ops.mjs';
const now=new Date('2026-12-27T16:00:00Z'),env={SHOPIFY_ADMIN_TOKEN:'synthetic'};
const variant=(qty,policy='deny',management='shopify')=>({price:'29.99',inventory_quantity:qty,inventory_policy:policy,inventory_management:management});
const p=(title,v,status='active')=>({title,status,variants:v});
const sample=[p('Stocked',[variant(3)]),p('Empty',[variant(0)]),p('Oversell',[variant(-1,'continue')]),p('Untracked',[variant(0,'deny',null)]),p('Draft',[variant(5)],'draft'),p('Mixed',[variant(2),variant(0,'continue')])];
const order=(financial,fulfillment)=>({name:'#123',financial_status:financial,fulfillment_status:fulfillment,email:'private@example.com'});
async function read(products=sample,orders=[order('paid',null),order('paid','partial'),order('pending',null),order('paid','fulfilled')],headers){
 let calls=0;
 const result=await readShopify(env,async(url,opts)=>{calls++;assert(!opts.method||opts.method==='GET');return {ok:true,headers,json:async()=>url.includes('orders.json')?{orders}:{products}}});
 assert.equal(calls,2);return result;
}
test('inventory distinguishes real tracked stock, denied zero, overselling and unknown; partial fulfillment is outstanding',async()=>{
 const r=await read();assert.deepEqual(r.inventory,{status:'complete',activeProducts:5,stockedProducts:2,outOfStockDeniedProducts:1,oversellRiskProducts:2,unverifiedProducts:1});
 assert.equal(r.unfulfilled,3);assert.equal(r.paidAwaitingFulfillment,2);assert.equal(r.supplierVerified,false);assert(!JSON.stringify(r).includes('private@example.com'));
 const s={};rememberSources(s,{drivenest:r},now);assert.deepEqual(s.settings.sources.drivenest.inventory,r.inventory);
 const report=businessOps(s,{},now);assert.equal(report.nextPriority,'DriveNest');assert.match(report.workflows[2].evidence,/2 paid orders awaiting fulfillment/);assert.match(report.workflows[2].evidence,/2 overselling risks/);assert.equal(report.externalActions,false);
 assert.doesNotMatch(businessOps(s,{},new Date(+now+3600001)).workflows[2].evidence,/overselling risks/);
});
test('partial inventory and order page never become full store totals',async()=>{
 const r=await read(sample,[],new Headers({link:'<next>; rel="next"'}));assert.equal(r.inventory.status,'partial');assert.equal(r.unfulfilled,null);assert.equal(r.paidAwaitingFulfillment,null);
 const s={};rememberSources(s,{drivenest:r},now);assert.match(businessOps(s,{},now).workflows[2].evidence,/observed page only/);
});
test('unknown fulfillment status is not falsely treated as zero or paid',async()=>{
 const r=await read(sample,[order('paid','unknown')]);assert.equal(r.orderReadStatus,'unavailable');assert.equal(r.unfulfilled,null);
 const missingFinancial=await read(sample,[order(undefined,null)]);assert.equal(missingFinancial.unfulfilled,1);assert.equal(missingFinancial.paidAwaitingFulfillment,null);
});
