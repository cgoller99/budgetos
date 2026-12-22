import { NextResponse } from "next/server";
import { verifyJarvisAdmin } from "@/lib/jarvis/buxmeAdmin";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getStripeClient } from "@/lib/stripe/stripeClient";

export const dynamic="force-dynamic";
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}});

export async function GET(){
 try {
  const owner=await verifyJarvisAdmin();
  if(!owner.ok)return reply({error:"Owner access required"},owner.status);
  const now=new Date().toISOString();
  const {data,error,count}=await createSupabaseAdminClient().from("profiles")
    .select("subscription_plan,subscription_status,apple_product_id",{count:"exact"})
    .eq("subscription_provider","apple").eq("is_disabled",false).ilike("apple_environment","production")
    .gt("subscription_current_period_end",now).in("subscription_status",["active","trialing"]);
  if(error||!data||data.length!==count)throw Error("Incomplete Apple records");
  const apple={pro:0,proPlus:0,trialing:0};
  const stripe={pro:0,proPlus:0,trialing:0};
  let appleCents=0, stripeCents=0, priced=true;
  for(const row of data){
    if(row.subscription_status==="trialing"){apple.trialing++;continue;}
    if(row.subscription_plan==="pro_plus")apple.proPlus++;
    else if(row.subscription_plan==="pro")apple.pro++;
    else throw Error("Unknown Apple plan");
    if(!row.apple_product_id?.endsWith(".monthly"))priced=false;
    appleCents+=row.subscription_plan==="pro_plus"?1499:799;
  }
  for await(const sub of getStripeClient().subscriptions.list({status:"all",limit:100})){
    if(!sub.livemode)throw Error("Live subscriptions required");
    if(sub.status==="trialing"){stripe.trialing++;continue;}
    if(sub.status!=="active")continue;
    const price=sub.items.data[0]?.price;
    if(price?.id===process.env.STRIPE_PRO_PLUS_PRICE_ID||sub.metadata.plan==="pro_plus")stripe.proPlus++;
    else if(price?.id===process.env.STRIPE_PRO_PRICE_ID||sub.metadata.plan==="pro")stripe.pro++;
    else throw Error("Unknown Stripe plan");
    if(sub.items.has_more)priced=false;
    for(const item of sub.items.data){
      const r=item.price.recurring;
      if(!r||!["month","year"].includes(r.interval)||item.price.currency!=="usd"||item.price.unit_amount===null){priced=false;continue;}
      stripeCents+=item.price.unit_amount*(item.quantity??1)/r.interval_count/(r.interval==="year"?12:1);
    }
  }
  const total=appleCents+stripeCents;
  return reply({apple,stripe,pro:apple.pro+stripe.pro,proPlus:apple.proPlus+stripe.proPlus,trialing:apple.trialing+stripe.trialing,
    mrr:priced?Math.round(total)/100:null,arr:priced?Math.round(total*12)/100:null,asOf:now,proceeds:null});
 }catch{return reply({error:"Subscription records unavailable"},503)}
}
