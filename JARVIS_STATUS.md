# JARVIS status

Snapshot from the hosted records on December 1, 2026, 7:59 AM ET. Later runs replace these counts. Do not treat this file as live revenue.

## Operating

- Hosted at https://buxme.co/jarvis. State is the BudgetOS Supabase row `public.jarvis_state` id `current`. Redis is not configured.
- The daily production check is `15 7 * * *` UTC (2:15 AM ET). The hobby plan rejects an hourly schedule. Do not edit that cron.
- A failed city is queued and the route continues. Two provider failures in a row stop that pass. The queue is retried on the next run with backoff.
- A copyright year alone is not a missing or broken website.

## Recorded December 1

- 297 public listings examined. Target is 1,000. Next city was Huntsville, Alabama, after the public map servers stopped answering.
- Nine businesses saved. Eight have a current matching website. Kelly and Stan’s Automotive was saved from a 2009 copyright and is not a qualified prospect under the current rule.
- No email was sent. No call was placed. Recorded website-agency revenue is zero.
- Stripe reported 1 active Buxme subscription. No customer record was saved. App Store downloads are not in Stripe.
- Shopify admin token is unset. The red V410 supplier cost is unknown. Nothing was published.

## Connected in production

- Resend accepts its key. The from-address is set. `JARVIS_POSTAL_ADDRESS` is not set, so outreach stays off.
- Stripe is connected. Supabase service role is connected.
- Agency inbox, Composio, Shopify admin, and Twilio are not set. The owner vault row has no saved secrets.

## Still required from Christian

Enter these in Jarvis → Settings → Accounts. Do not paste them into chat.

1. Postal address.
2. One agency inbox address, or a Composio key.
3. Shopify admin token for `unungx-1m`.
4. Twilio account SID, auth token, Twilio number, and the verified owner phone.

Links: Vercel environment variables, Shopify apps for `unungx-1m`, Twilio console, Composio, Resend domains. The in-app Accounts page has the same links.
