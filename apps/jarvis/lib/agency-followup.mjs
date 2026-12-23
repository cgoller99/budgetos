import { createHash } from 'node:crypto';

export function agencyIdentity(value) {
  const email=String(value ?? '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/)?.[0];
  return email ? createHash('sha256').update(email).digest('hex') : '';
}

export function agencyReplyBody(value) {
  const lines=String(value ?? '').replace(/\r\n/g,'\n').split('\n');
  if (/^\s*(re|fwd?)\s*:/i.test(lines[0] || '')) lines.shift();
  const clean=[];
  for(const line of lines) {
    if (/^\s*(?:>|On .+ wrote:|[- ]*Original Message[- ]*|[- ]*Forwarded message[- ]*|From:\s)/i.test(line)) break;
    clean.push(line);
  }
  return clean.join('\n').trim().slice(0,4000);
}

export function agencyReplyIntent(value) {
  const text=agencyReplyBody(value);
  if (/\b(unsubscribe|stop (?:emailing|contacting|sending)|remove me|do not contact|opt[ -]?out|don['’]t (?:email|contact))\b/i.test(text)) return {kind:'opt-out',text};
  if (/\b(out of office|automatic reply|auto[- ]?reply|delivery status notification|undeliverable|mail delivery failed|vacation responder)\b/i.test(text)) return {kind:'automatic',text};
  if (/\b(not interested|no thanks|no thank you|not (?:looking|accepting)|already (?:have|hired|working with)|do not need|don['’]t need|not at this time|no longer interested|not (?:ready|able) to (?:proceed|accept))\b/i.test(text)) return {kind:'declined',text};
  if (/\b(percent off|discount|lower the price|cut the price|for free|waive|net \d+)\b/i.test(text) || /%\s*off/i.test(text)) return {kind:'negotiation',text};
  if (/\b(i accept|we accept|accepted the quote|accept the quote|accept your quote|deposit paid|paid the deposit|sent the deposit|deposit is sent)\b/i.test(text)) return {kind:'acceptance',text};
  if (/\b(quote|estimate|how much|pricing|price range|what(?:'s| is) the (?:price|cost))\b/i.test(text)) return {kind:'quote',text};
  if (/\b(call|zoom|meeting|meet|schedule|appointment)\b/i.test(text) && /\b(works|available|can we|could we|let['’]?s|would|schedule|book)\b/i.test(text)) return {kind:'meeting',text};
  if (/\b(interested|yes|let['’]?s (?:do|start|proceed)|need (?:a|our|the) (?:new )?website|want (?:a|our|the) (?:new )?website|looking for (?:a )?(?:web|website))\b/i.test(text)) return {kind:'interested',text};
  return {kind:'unknown',text};
}

// Deterministic estimates are private, nonbinding proposals; customer acceptance and payment are separate.
export function agencyScopeEstimate(kind,body='') {
  if(!['quote','interested'].includes(kind))return null;
  const t=agencyReplyBody(body);
  if(!/\b(?:one[ -]page|single[ -]page|1[ -]page)\b/i.test(t)||/\b(?:not a|rather than|instead of)\s+(?:one[ -]page|single[ -]page|1[ -]page)\b/i.test(t))return null;
  if(/\b(?:booking|appointments|ecommerce|e-commerce|checkout|payments|membership|logins?|database|custom integration|api|multi[ -]page|multiple pages|online store|copywriting|logo design|seo campaign|(?:two|three|four|five|[2-9])\s+pages?)\b/i.test(t))return null;
  if(/\b(?:no|without|don['’]t need|do not need)\s+(?:a\s+)?(?:contact|inquiry)\s+form\b/i.test(t))return {total:250,deposit:125,balance:125,currency:'USD',scope:'One-page informational site, customer-supplied content, standard contact details and one revision; no form or custom integration; hosting/domain separate.',status:'proposed'};
  if(/\b(?:contact|inquiry)\s+form\b/i.test(t))return {total:500,deposit:250,balance:250,currency:'USD',scope:'One-page website with standard inquiry form, customer-supplied content and one revision; hosting/domain separate.',status:'proposed'};
  if(/\b(?:brochure|informational|static|contact details|contact information)\b/i.test(t))return {total:250,deposit:125,balance:125,currency:'USD',scope:'One-page informational site, customer-supplied content, standard contact details and one revision; no form or custom integration; hosting/domain separate.',status:'proposed'};
  return null;
}
export function prepareAgencyFollowup(kind,body='') {
  const quote=agencyScopeEstimate(kind,body);
  if(quote)return 'Thanks for the details. My proposed price is $'+quote.total+' for '+quote.scope+' The proposed deposit is $'+quote.deposit+' after written acceptance, with $'+quote.balance+' due after final approval. Please confirm the scope, content and preferred launch date by email. No payment is requested until the quote is approved.';
  return ({
    quote:'Thanks for getting back to me. Straightforward one-page websites generally range from $250 to $500, depending on scope. Could you confirm the pages, the content you can provide, contact or booking features, and your preferred launch date by email? I will confirm the exact written price before any work begins.',
    meeting:'Thanks for getting back to me. I handle website consultations by email so we can keep the details in writing. Could you send the pages, features, and preferred launch date you have in mind? I can follow up with a written proposal.',
    interested:'Thanks for your interest. I can prepare a website preview and written proposal by email. Please send your existing website (if any), preferred pages, and any features you need.',
    acceptance:'Thanks for your reply. I will verify the previously approved quote, the agreed scope and any payment before confirming the project and next steps by email.',
    negotiation:'Thanks for letting me know. I will review the scope and pricing before confirming whether I can make an adjustment. I will follow up with a written proposal by email.'
  })[kind] ?? null;
}
