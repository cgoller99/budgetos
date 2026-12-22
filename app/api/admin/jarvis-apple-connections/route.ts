import { rateReader } from "@/lib/jarvis/revenueFx.mjs";
import { NextRequest, NextResponse } from "next/server";
import { verifyJarvisAdmin } from "@/lib/jarvis/buxmeAdmin";
import { appleToken, parseSales } from "@/lib/jarvis/appleCore.mjs";
import { gunzipSync } from "node:zlib";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}});
const e=process.env;
const asc=()=>({keyId:e.ASC_KEY_ID?.trim(),issuer:e.ASC_ISSUER_ID?.trim(),privateKey:e.ASC_PRIVATE_KEY});
const has=(v:unknown[])=>v.every(x=>typeof x==="string"&&x.trim().length>0);
export async function GET(req:NextRequest){
 try{
 const owner=await verifyJarvisAdmin();if(!owner.ok)return reply({error:"Owner access required"},owner.status);
 const ac=has([...Object.values(asc()),e.ASC_VENDOR_NUMBER,e.APPLE_IAP_APP_APPLE_ID,e.ASC_APP_SKU]);

 const mode=req.nextUrl.searchParams.get("mode")||"status";
 if(mode==="status")return reply({appStore:{configured:ac}});

 if(mode!=="sales")return reply({error:"Unsupported mode"},400);
 if(!ac)return reply({error:"App Store Connect keys not configured"},503);
 const now=new Date(),month=req.nextUrl.searchParams.get("period")||new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1)).toISOString().slice(0,7); const daily=/^\d{4}-\d{2}-\d{2}$/.test(month); const dateText=daily?month:month+"-01"; const parsed=new Date(dateText+"T00:00:00Z"); if((!daily&&!/^\d{4}-\d{2}$/.test(month))||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==dateText||parsed>now)return reply({error:"Invalid period"},400);
 const url=new URL("https://api.appstoreconnect.apple.com/v1/salesReports");
 const filters={frequency:daily?"DAILY":"MONTHLY",reportType:"SALES",reportSubType:"SUMMARY",vendorNumber:e.ASC_VENDOR_NUMBER!.trim(),reportDate:month,version:"1_0"};
 for(const [k,v] of Object.entries(filters))url.searchParams.set("filter["+k+"]",v);
 const r=await fetch(url,{headers:{Authorization:"Bearer "+appleToken(asc())},cache:"no-store",signal:AbortSignal.timeout(15000)});
 if(!r.ok)return reply({error:"Apple sales report unavailable",period:month,providerStatus:r.status},r.status===404?404:502);
 const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length>8_000_000)return reply({error:"Report too large"},502);
 const data=bytes[0]===31&&bytes[1]===139?gunzipSync(bytes,{maxOutputLength:32_000_000}).toString("utf8"):bytes.toString("utf8");
 const result=parseSales(data,e.APPLE_IAP_APP_APPLE_ID!.trim(),e.ASC_APP_SKU!.trim());
 const foreign=result.estimatedProceedsByCurrency.some(v=>v.currency!=="USD" && v.amount!==0);
 let usd:number|null=null;
 if(daily||!foreign){
   try {const rate=rateReader(); let total=0; for(const v of result.estimatedProceedsByCurrency)if(v.amount)total+=v.amount*await rate(v.currency,month);usd=total;}catch{usd=null;}
 }
 return reply({period:month,...result,estimatedNetUsd:usd,needsDaily:!daily&&foreign,note:"Estimated developer proceeds, not settled payouts; currencies separate."});
 }catch{return reply({error:"Apple integration unavailable"},503)}
}
