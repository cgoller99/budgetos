import { NextResponse } from "next/server";
import { verifyJarvisAdmin } from "@/lib/jarvis/buxmeAdmin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
export const dynamic = "force-dynamic";
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}});
export async function GET(){
 try {
 const owner=await verifyJarvisAdmin();
 if(!owner.ok)return reply({error:"Owner access required"},owner.status);
 const db=await createSupabaseServerClient();
 const {data:{user},error}=await db.auth.getUser();
 if(error||user?.id!==owner.userId)return reply({error:"Owner access required"},403);
 const now=new Date(), parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const part=(k:string)=>parts.find(p=>p.type===k)?.value??"";
 const month=part("year")+"-"+part("month"), today=month+"-"+part("day");
 const [ar,tr,gr]=await Promise.all([
 db.from("accounts").select("name,nickname,type,balance,record_kind,last_synced_at",{count:"exact"}).eq("user_id",user.id).is("archived_at",null).eq("is_hidden",false).eq("record_kind","account"),
 db.from("transactions").select("transaction_type,amount,transaction_date",{count:"exact"}).eq("user_id",user.id).gte("transaction_date",month+"-01").lte("transaction_date",today).in("transaction_type",["income","expense"]),
 db.from("goals").select("name,current_amount,target_amount",{count:"exact"}).eq("user_id",user.id)
 ]);
 for(const r of [ar,tr,gr])if(r.error||!r.data||r.count===null||r.count!==r.data.length)return reply({error:"Incomplete financial records"},503);
 const accounts=ar.data??[],tx=tr.data??[],goals=gr.data??[];
 const sum=<T,>(rows:T[],fn:(r:T)=>number)=>rows.reduce((n,r)=>n+fn(r),0);
 const daily=new Map<string,number>();
 for(const t of tx)if(t.transaction_type==="expense")daily.set(t.transaction_date,(daily.get(t.transaction_date)??0)+Math.abs(t.amount));
 return reply({asOf:now.toISOString(),cash:sum(accounts.filter(a=>["checking","savings","cash"].includes(a.type)),a=>a.balance),credit:sum(accounts.filter(a=>a.type==="credit_card"),a=>a.balance),income:sum(tx.filter(t=>t.transaction_type==="income"),t=>Math.abs(t.amount)),expenses:sum(tx.filter(t=>t.transaction_type==="expense"),t=>Math.abs(t.amount)),goalCurrent:sum(goals,g=>g.current_amount),goalTarget:sum(goals,g=>g.target_amount),accounts:accounts.map(a=>({name:a.nickname||a.name,balance:a.balance})),goals:goals.map(g=>({name:g.name,current:g.current_amount,target:g.target_amount})),dailyExpenses:[...daily].map(([date,value])=>({date,value}))});
 }catch{return reply({error:"Personal finance unavailable"},503)}
}
