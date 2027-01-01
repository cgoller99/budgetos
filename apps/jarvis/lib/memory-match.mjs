const filler=new Set('a an the my me about what which when where why how that this are was is did does do to for with have has had and or of on in at from please you your i can could would should tell remember saved notes note memory memories show find search recall'.split(' '))
function tokens(value){
 const words=String(value??'').normalize('NFKC').toLowerCase()
  .replace(/\bdrive\s+nest\b/g,'drivenest').replace(/\bbux\s+me\b/g,'buxme')
  .replace(/\b([a-z])[\s‐‑–-]+(\d{2,4})\b/g,'$1$2')
  .match(/[\p{L}\p{N}]+/gu)||[]
 return [...new Set(words.filter(w=>w.length>1&&!filler.has(w)))]
}
export function matcher(query){
 const terms=tokens(query)
 return row=>{
  const words=new Set(tokens(String(row.title||'')+' '+row.text))
  return terms.reduce((n,t)=>n+Number(words.has(t)||(t.length>=4&&(t.endsWith('s')?words.has(t.slice(0,-1)):words.has(t+'s')))),0)
 }
}
