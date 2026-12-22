import { NextResponse } from "next/server";
import { verifyJarvisAdmin } from "@/lib/jarvis/buxmeAdmin";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getStripeClient } from "@/lib/stripe/stripeClient";
export const dynamic="force-dynamic";
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}});
export async function GET(){
 try {
 const owner=await verifyJarvisAdmin();if(!owner.ok)return reply({error:"Owner access required"},owner.status);
 const db=createSupabaseAdminClient();
 const rows=[];
 for(let page=1;;page++){
 const {data,error}=await db.auth.admin.listUsers({page,perPage:200});
 if(error)throw Error("Accounts unavailable");
 rows.push(...data.users);if(data.users.length<200)break;
 }
 const profiles=[];
 for(let i=0;i<rows.length;i+=100){
 const {data,error}=await db.from("profiles").select("id,full_name,subscription_plan,subscription_status,subscription_provider,subscription_current_period_end,apple_environment,admin_founder_granted,is_disabled,stripe_customer_id").in("id",rows.slice(i,i+100).map(u=>u.id));
 if(error)throw Error("Profiles unavailable");profiles.push(...data);
 }
 const byId=new Map(profiles.map(p=>[p.id,p]));
 const billing=new Map<string,{status:string,monthlyUsd:number|null}[]>();
 const linked=new Map(profiles.filter(p=>p.stripe_customer_id).map(p=>[p.stripe_customer_id,p.id]));
 let stripeAvailable=true;
 try{
 const stripe=getStripeClient();
 for await(const s of stripe.subscriptions.list({status:"all",limit:100})){
 if(s.status!=="active"&&s.status!=="trialing")continue;
 const id=typeof s.customer==="string"?s.customer:s.customer.id;
 let total=0,valid=!s.items.has_more;
 for(const i of s.items.data){const r=i.price.recurring;if(!r||i.price.currency!=="usd"||i.price.unit_amount===null||!r.interval_count||!["month","year"].includes(r.interval)){valid=false;continue}total+=i.price.unit_amount*(i.quantity??1)/100/r.interval_count/(r.interval==="year"?12:1);}
 const entry={status:s.status,monthlyUsd:valid?total:null};
 const account=linked.get(id)??s.metadata.user_id;
 if(account)billing.set(account,[...(billing.get(account)??[]),entry]);
 }
 }catch{stripeAvailable=false;billing.clear();}
 return reply({stripeAvailable,customers:rows.map(u=>{const p=byId.get(u.id);return {email:u.email??null,name:p?.full_name??null,joined:u.created_at,lastSignIn:u.last_sign_in_at??null,plan:p?.subscription_plan??null,status:p?.subscription_status??null,provider:p?.subscription_provider??null,periodEnd:p?.subscription_current_period_end??null,appleEnvironment:p?.apple_environment??null,founder:p?.admin_founder_granted??false,disabled:p?.is_disabled??false,stripe:billing.get(u.id)??[]};})});
 }catch{return reply({error:"Customer records unavailable"},503)}
}
