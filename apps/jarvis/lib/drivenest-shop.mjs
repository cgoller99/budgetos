export const driveNestHost='unungx-1m.myshopify.com';
export const driveNestApi='2026-10';
export const validShop=host=>[driveNestHost,'drivenestautocare.myshopify.com'].includes(host);
// Treat only merchandise-related phrases as inventory. Keep financial terms blocked.
export function merchandise(text){
 return text.replace(/\b(?:in stock|out of stock|low stock|stock (?:levels?|counts?|availability|on hand)|(?:scanner|product|warehouse|supplier|v410|store|shopify|us) stock)\b(?!\s+(?:market|price|portfolio|investment|trading|ticker|options|shares)\b)/gi,'inventory');
}
export function variantStatus(variants){
 if(!Array.isArray(variants)||!variants.length)return 'Unknown';
 const tracked=v=>v&&typeof v.inventory_management==='string'&&v.inventory_management.trim()&&Number.isSafeInteger(v.inventory_quantity);
 if(variants.some(v=>v?.inventory_policy==='continue'&&(!tracked(v)||v.inventory_quantity<=0)))return 'Oversell risk';
 if(variants.some(v=>!tracked(v)))return 'Unverified';
 if(variants.some(v=>v.inventory_quantity>0))return 'Positive tracked stock';
 return variants.every(v=>v.inventory_policy==='deny')?'Out of stock':'Unknown';
}
export function projectSnapshot(row,now){
 if(row?.source!==driveNestHost||typeof row.capturedAt!=='string')return null;
 const at=Date.parse(row.capturedAt);
 if(!Number.isFinite(at)||at>now)return null;
 const result={asOf:new Date(at).toISOString()};
 if(row.orders&&Number.isSafeInteger(row.orders.open)&&row.orders.open>=0){
  result.open=row.orders.open;
  if(Number.isSafeInteger(row.orders.openValueCents)&&row.orders.openValueCents>=0)result.value=(row.orders.openValueCents/100).toFixed(2);
 }
 if(Array.isArray(row.products)&&row.products.length<=100&&row.products.every(p=>p&&typeof p.title==='string'&&p.title.length<=200&&['active','draft','archived'].includes(p.status)&&typeof p.usd==='string'&&/^\d{1,8}\.\d{2}$/.test(p.usd)&&Number.isSafeInteger(p.quantity))){
  result.items=row.products.map(({title,status,usd,quantity})=>({title,status,usd,quantity}));
  const active=result.items.filter(x=>x.status==='active');
  result.active=active.length;result.stocked=active.filter(x=>x.quantity>0).length;
 }
 return result.items||result.open!==undefined?result:null;
}
