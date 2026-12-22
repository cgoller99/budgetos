import {createHash} from 'node:crypto'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export const catalog={
 "desktop-draft":{cost:0,description:"Create and verify an exact private text draft in an isolated Windows editor. No publication, arbitrary app access or sending.",validate:a=>!!a&&Object.keys(a).sort().join(',')==='body,title'&&typeof a.title==='string'&&a.title.length>=3&&a.title.length<=100&&!/[\u0000-\u001f]/.test(a.title)&&typeof a.body==='string'&&a.body.trim().length>=3&&a.body.length<=1500&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(a.body)&&!/(password|passphrase|bearer\s+|api[ _-]?key|private key|access[ _-]?token|sk-[\w-]{8,})/i.test(a.title+' '+a.body)},
 "browser-check":{cost:0,description:"Open the public business homepage in an isolated Windows browser and verify HTTP status and page title. No sign-in or writes.",validate:a=>!!a&&Object.keys(a).length===1&&["Buxme","DriveNest"].includes(a.brand)},
 report:{cost:0,description:'Create a private marketing script or business checklist through restricted OpenClaw',validate:a=>a&&Object.keys(a).sort().join(',')==='brand,kind'&&['campaign','review'].includes(a.kind)&&['Buxme','Vexora','DriveNest'].includes(a.brand)},
 knowledge:{cost:0,description:'Retrieve approved owner knowledge from existing Obsidian through OpenJarvis',validate:a=>a&&Object.keys(a).length===1&&typeof a.query==='string'&&/^[\w ,.!?-]{3,120}$/.test(a.query)}
}
export const planTool={"type":"function","function":{"name":"propose_delegated_work","description":"Propose bounded business subtasks with dependencies, including read-only public website checks and exact private desktop drafts. This does not execute. No child receives additional permissions.","parameters":{"type":"object","additionalProperties":false,"required":["objective","steps"],"properties":{"objective":{"type":"string","maxLength":600},"steps":{"type":"array","minItems":1,"maxItems":8,"items":{"type":"object","additionalProperties":false,"required":["id","role","tool","args","after"],"properties":{"id":{"type":"string"},"role":{"type":"string","enum":["research","business","review"]},"tool":{"type":"string","enum":["report","knowledge","browser-check","desktop-draft"]},"args":{"type":"object","properties":{"title":{"type":"string","maxLength":100},"body":{"type":"string","maxLength":1500},"kind":{"type":"string","enum":["campaign","review"]},"brand":{"type":"string","enum":["Buxme","Vexora","DriveNest"]},"query":{"type":"string"}}},"after":{"type":"array","items":{"type":"string"}}}}}}}}}
export function proposePlan(args){
 // No database, file write, shell or model call occurs during proposal.
 if(!args||Object.keys(args).some(k=>!['objective','steps'].includes(k))||typeof args.objective!=='string'||!args.objective.trim()||args.objective.length>600||/(password|secret|api.?key|bearer )/i.test(args.objective))throw Error('Invalid objective')
 if(!Array.isArray(args.steps)||args.steps.length<1||args.steps.length>8)throw Error('Invalid steps')
 const seen=new Set()
 for(const s of args.steps){
 if(!s||Object.keys(s).some(k=>!['id','role','tool','args','after'].includes(k))||!Object.hasOwn(catalog,s.tool)||typeof s.id!=='string'||!/^[a-z][a-z0-9-]{0,30}$/.test(s.id)||seen.has(s.id)||!['research','business','review'].includes(s.role)||!catalog[s.tool]?.validate(s.args)||!Array.isArray(s.after)||s.after.length>7||s.after.some(d=>!seen.has(d)))throw Error('Invalid bounded plan')
 seen.add(s.id)
 }
 return {status:'proposed',executed:false,id:digest(args),plan:structuredClone(args)}
}

