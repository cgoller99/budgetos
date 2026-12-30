// Structured, zero-model operations. Only the caller's permission-checked
// record readers are available. No owner workspace, external tools or secrets.
const usd=cents=>'$'+(cents/100).toFixed(2);
const title=value=>String(value||'').replace(/\s+/g,' ').trim().slice(0,95);
const finish=x=>x.replace(/[.!?]+$/,'').trim();
export async function operationsAnswer({text,read,requireAccess}){
 const question=finish(text.replace(/’/g,"'").replace(/^(?:hey[ ,]+)?jarvis[, ]+/i,'').replace(/^please\s+/i,''));
 const tasks=/^(?:what(?:'s| is) (?:left|next|pending)(?: for (?:me|drive ?nest))?|where did we leave off|(?:my |our )?(?:open |pending )?tasks|(?:show|list|read)(?: me)? (?:my |our |the )?(?:open |pending )?tasks|what tasks (?:are open|do we have))$/i;
 if(tasks.test(question)){
  const doc=await read('tasks');
  const open=(doc.items||[]).filter(r=>r.status==='open');
  return open.length?'DriveNest has '+open.length+' open task'+(open.length===1?'':'s')+'. '+open.slice(0,4).map((r,i)=>String(i+1)+'. '+title(r.text)).join(' '):
   'No open DriveNest tasks. Say “Create task: Check U.S. inventory with the supplier” to add one.';
 }
 if(/^(?:list|show|read)(?: me)? (?:my )?(?:private )?(?:notes|memories|saved preferences)$/i.test(question)){
   const notes=(await read('memory')).items||[];
   return notes.length?notes.slice(-5).map(r=>r.text).join('\n'):'You have no private DriveNest notes yet.';
 }
 if(/^(?:(?:show|check|list)(?: me)? (?:my |the )?)?(?:pending |open |requested )?(?:expense requests|expenses awaiting approval|pending expenses)$/i.test(question)){
   const rows=((await read('finance')).expenses||[]).filter(r=>r.status==='requested');
   return rows.length?rows.length+' awaiting approval. '+rows.slice(0,4).map(r=>usd(r.amount)+' for '+title(r.text)).join('. '):'No DriveNest expenses are awaiting approval.';
 }
 if(/^(?:unit )?margin\b/i.test(question)){
   requireAccess('finance');
   const match=question.match(/^(?:unit )?margin[:, ]+sale\s+\$?(\d{1,6}(?:\.\d{1,2})?)[, ]+cost\s+\$?(\d{1,6}(?:\.\d{1,2})?)[, ]+shipping\s+\$?(\d{1,6}(?:\.\d{1,2})?)[, ]+fees\s+\$?(\d{1,6}(?:\.\d{1,2})?)$/i);
   if(!match||Number(match[1])===0)return 'Include all four amounts, for example “Margin: sale 30, cost 10, shipping 4, fees 1”.';
   const [sale,cost,shipping,fees]=match.slice(1).map(n=>Math.round(Number(n)*100));
   const net=sale-cost-shipping-fees;
   return 'Per unit after the listed costs: '+(net<0?'-':'')+usd(Math.abs(net))+' ('+(net/sale*100).toFixed(2)+'%). This estimate excludes other expenses and does not change the profit ledger.';
 }
 const supplier=question.match(/^(?:(?:write|prepare|draft)(?: me)? (?:a |an )?)?supplier (?:inquiry|request|email|message|quote request)(?: for|:)\s*(.+)$/i);
 if(supplier){
   requireAccess('research');
   return 'Supplier draft\nHello, we’re evaluating '+title(supplier[1])+' for DriveNest Auto Care. Please confirm the exact model, available U.S. warehouse quantity, cost for one unit including domestic delivery, dispatch time, tracking, return address and warranty. Can you provide product photos we may use commercially? This is a quote request only.';
 }
 const support=question.match(/^(?:(?:write|draft|prepare) (?:a )?)?(?:customer (?:response|reply|email)|reply to (?:a |the )?customer)(?: about|:| for)?\s*(.*)$/i);
 if(support){
   requireAccess('customers');
   const issue=support[1];
   if(/damag|brok|defect|wrong item/i.test(issue))return 'Customer draft\nI’m sorry your item arrived with a problem. Please send your order number and a photo of the item and packaging so our team can review the next steps. Please leave payment details out of the message.';
   if(/delivery|shipping|late|track|where.*order/i.test(issue))return 'Customer draft\nThanks for reaching out. Please send your order number so we can check the latest fulfillment and tracking information. We’ll follow up once we’ve verified it.';
   return 'Customer draft\nThanks for contacting DriveNest Auto Care. Which product is this about, and what can we help you with? For an existing purchase, please include your order number and leave out payment details.';
 }
 const ad=question.match(/^(?:(?:write|draft|create|make|prepare)(?: me)? (?:a |an )?)?(?:(?:drive ?nest|marketing|social|instagram) )?(caption|post|reel|video|video script)(?: for| about|:)\s*(.+)$/i);
 if(ad){
   requireAccess('marketing');
   const product=title(ad[2]);
   if(!product||product.length<2||/https?:|@|\$|[<>]/i.test(product))return 'Give me just the product name so I can draft the copy.';
   const script=/video|reel/i.test(ad[1]);
   const hook='Is '+product+' right for your garage?';
   const copy=hook+' Take a closer look at the details and check compatibility with your vehicle before you buy. Explore DriveNest Auto Care.';
   return (script?'Video draft\n0–4s: Show the product. “'+hook+'”\n4–13s: Demonstrate one verified feature in a real setup.\n13–20s: Show fitment information and the product page.\n':'')+
     'Caption draft\n'+copy+'\n#DriveNest #AutoCare\nReview the product, footage rights, inventory and store link before publishing.';
 }
 if(/^(?:show|list|read)(?: me)? (?:the |our )?(?:supplier research|research notes|marketing drafts)$/i.test(question)){
   const rows=(await read(/marketing/i.test(question)?'marketing':'research')).items||[];
   return rows.length?rows.slice(-3).reverse().map(r=>title(r.text)).join('\n'):'No matching DriveNest records yet.';
 }
 return null;
}
