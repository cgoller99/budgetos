import { NextResponse } from "next/server";
import { verifyJarvisAdmin } from "@/lib/jarvis/buxmeAdmin";
import { getStripeClient } from "@/lib/stripe/stripeClient";
import { summarizeStripeLedger } from "@/lib/admin/stripeEarnings.mjs";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET() {
  const owner = await verifyJarvisAdmin();
  if (!owner.ok) return NextResponse.json({error:"Owner access required"}, {status:owner.status, headers});
  try {
    const through = Math.floor(Date.now() / 1000) - 1;
    const ledger = getStripeClient().balanceTransactions.list({limit:100, created:{lte:through}});
    const summary = await summarizeStripeLedger(ledger);
    return NextResponse.json({through, ...summary}, {headers});
  } catch {
    return NextResponse.json({error:"Stripe history unavailable"}, {status:503, headers});
  }
}
