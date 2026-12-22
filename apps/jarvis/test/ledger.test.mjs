import test from 'node:test'
import assert from 'node:assert/strict'
import {hydrate,ledger,report} from '../lib/trading/ledger.mjs'
import {openLong,closePosition} from '../lib/trading/broker.mjs'
test('durable paper slots, restart and closing fill',async()=>{
 let row=null
 const mock=async(url,o)=>{
 if(o.method==='GET')return Response.json(row?[row]:[])
 row=JSON.parse(o.body);return Response.json([{version:row.version}])
 }
 const db=()=>ledger({url:'https://local.invalid',key:'dummy'},mock)
 const now=new Date(),s=hydrate(null,now)
 s.lastTickAt=now.toISOString()
 const opened=openLong(s.portfolio,{symbol:'BTCUSDT',mid:50000,stopDistance:1000,strategyId:'test',reason:'fixture',at:now})
 assert.ok(opened.ok)
 await db().commit('today',null,s,{actions:[]})
 const saved=await db().load('today')
 assert.equal(report(saved).books[0].total,1)
 await assert.rejects(db().commit('today',saved,s,{actions:[]}))
 const next=hydrate(saved,now),later=new Date(+now+900000)
 next.lastTickAt=later.toISOString()
 assert.ok(closePosition(next.portfolio,{positionId:next.portfolio.positions[0].id,mid:51000,reason:'fixture',at:later}).ok)
 await db().commit('today',saved,next,{actions:[]})
 const after=report(await db().load('today'))
 assert.equal(after.books[0].total,2)
 assert.equal(after.books[1].cash,1000)
 assert.equal(after.books[0].realMoneyDisabled,true)
 assert.throws(()=>hydrate({portfolio:{}},now))
})
