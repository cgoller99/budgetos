import {createSupabaseStore} from '../supabaseStore.mjs'
import {emptyTradingState} from './state.mjs'
import {portfolioSnapshot} from './broker.mjs'
import {isUsEquitySessionOpen} from './session.mjs'

const keys=['portfolio','equityPortfolio','equityFocusIndex','strategies','equityStrategies','createdAt','lastTickAt']
export function ledger(db,fetchImpl){
 const repo=createSupabaseStore({...db,fetchImpl,id:'paper-books-v1',readCacheMs:0})
 return {
  async control(day,body){
    await repo.update(day,row=>{
      const a=row.settings.books
      if(!a)throw Error('Awaiting first paper cycle')
      for(const p of [a.portfolio,a.equityPortfolio]){
        if(typeof body.paused==='boolean')p.paused=body.paused
        if(body.emergencyStop===true)p.emergencyStop=true
        if(body.emergencyStop===false&&body.resume===true){p.emergencyStop=false;p.paused=false}
      }
      a.revision=(a.revision||0)+1
    })
  },
  async load(day){return (await repo.read(day)).settings.books},
  async commit(day,prior,state,result){
   const slot=Math.floor(Date.parse(state.lastTickAt)/900000)
   const next=Object.fromEntries(keys.map(k=>[k,state[k]]))
   next.slot=slot
   next.revision=prior?.revision||0
   next.daily=Object.fromEntries(Object.entries(state.equityCache.daily).map(([k,v])=>[k,v.slice(-100)]))
   next.history=[...(prior?.history||[]),{at:state.lastTickAt,actions:result.actions.filter(a=>a.type!=='forward'),errors:result.errors,equityError:result.equityError,quotes:state.paperQuotes}].slice(-48)
   await repo.update(day,row=>{
    const saved=row.settings.books
    if(saved?.revision!==prior?.revision||saved?.slot!==prior?.slot||!(slot>(saved?.slot??-1)))throw Error('Duplicate or superseded paper slot')
    row.settings.books=next
   })
  }
 }
}
export function hydrate(previous,now){
 const next=emptyTradingState(now)
 if(previous){
  for(const key of ['portfolio','equityPortfolio']){
   const p=previous[key]
   if(p?.startingCash!==1000||!Number.isFinite(p.cash)||p.realMoneyDisabled!==true||!['positions','fills','closed'].every(k=>Array.isArray(p[k])))throw Error('Invalid saved paper book')
  }
  next.equityCache.daily=structuredClone(previous.daily||{});for(const key of keys)if(previous[key]!==undefined)next[key]=structuredClone(previous[key])
 }
 return next
}
// Read-only curve from actual closed paper trades, not synthetic mark-to-market data.
export function realizedCurve(p,at){
 const rows=p.closed.map(t=>({at:Date.parse(t.closedAt),pnl:t.pnl})).filter(t=>Number.isFinite(t.at)&&Number.isFinite(t.pnl)).sort((a,b)=>a.at-b.at);
 if(rows.length!==p.closed.length)return null;
 let total=0;
 const start=Date.parse(p.createdAt),end=Date.parse(at);
 if(!Number.isFinite(start)||!Number.isFinite(end))return null;
 const points=[[Math.min(start,rows[0]?.at??start),0]];
 for(const t of rows){total+=t.pnl;points.push([t.at,total]);}
 points.push([Math.max(end,points.at(-1)[0]),total]);
 return points;
}
export function report(saved){
 if(!saved)return {pending:true}
 const s=hydrate(saved,new Date())
 return {paperOnly:true,at:s.lastTickAt,started:s.createdAt,marketOpen:isUsEquitySessionOpen(new Date()),history:saved.history.slice(-6),books:[s.portfolio,s.equityPortfolio].map(p=>({...portfolioSnapshot(p),positions:p.positions,fills:p.fills.slice(-10),total:p.fills.length,realizedHistory:realizedCurve(p,s.lastTickAt)}))}
}