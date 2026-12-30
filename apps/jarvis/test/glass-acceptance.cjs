const {chromium}=require(process.env.JARVIS_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict');
const html=require('../../../lib/jarvis/glass.json').html;
const cfg=process.platform==='win32'?{channel:'chrome',headless:true}:{headless:true};
(async()=>{
 const {ownerNotes}=await import('../lib/owner-notes.mjs');
 const {quickStatus,quickIntent}=await import('../lib/quick-status.mjs');
 const {operationsPage}=await import('../lib/drivenest-operations-page.mjs');
 const {performOperation,FEATURES}=await import('../lib/drivenest-operations.mjs');
 const browser=await chromium.launch(cfg);let errors=[],soundCalls=0,reads=0,saves=0;
 const state={memory:[],tasks:[{title:'Check open requests',status:'proposed'}]};
 const store={mode:'supabase',readSelected:async()=>structuredClone(state),
  update:async(day,f)=>{let draft=structuredClone(state);f(draft);state.memory=draft.memory;return draft}};
 const json=(data,status,headers)=>Response.json(data,{status,headers});
 const identity={user_id:'manager',role:'manager',active:true,permissions:Object.fromEntries(FEATURES.map(k=>[k,true]))};
 const records={chat:{items:[]},tasks:{items:[{text:'Check DriveNest supplier rates',status:'open'}]},marketing:{items:[]},memory:{items:[]}};
 const managerStore={records:async keys=>keys.map(k=>({id:k,kind:k.split(':')[0],subject_id:k.includes(':')?'manager':null,document:records[k.split(':')[0]]})),mutate:async(id,k,a,f)=>f(records[k])};
 let videoReads=0;
 const windowTest=async(viewport,manager=false)=>{
  const ctx=await browser.newContext({viewport,isMobile:viewport.width<600,hasTouch:viewport.width<600});
  const page=await ctx.newPage();page.setDefaultTimeout(3000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.dismiss());
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    let data={};
    if(path==='/jarvis')return route.fulfill({contentType:'text/html',body:manager?operationsPage('manager').html:html});
    if(path==='/jarvis/api/owner-memory'){
      const b=req.method()==='POST'?req.postDataJSON():null;if(b)saves++;else reads++;
      const response=await ownerNotes({request:{method:req.method()},access:{buxme:'required',userId:'owner'},store,day:'2026-12-29',json,readJson:async()=>b});
      return route.fulfill({status:response.status,json:await response.json()});
    }
    if(path==='/jarvis/api/speech'){soundCalls++;return route.fulfill({contentType:'audio/mpeg',body:Buffer.alloc(600,2)})}
    if(path==='/jarvis/api/glass/chat'){
       const b=req.postDataJSON(),intent=quickIntent(b.text);data=await quickStatus({intent,store,owner:'owner',statusStore:()=>store,now:Date.now()})||{};
    }
    if(path==='/jarvis/api/drivenest-workspace'){
       data=req.method()==='POST'?await performOperation(managerStore,identity,req.postDataJSON()):{role:'manager',permissions:identity.permissions,records};
    }
    if(path==='/jarvis/api/marketing-review'){
       videoReads++; data={review:null};
    }
    return route.fulfill({json:data});
  });
  await page.goto('https://jarvis.test/jarvis');
  if(manager){
   await page.locator('#nav button').filter({hasText:'JARVIS'}).click();
   const ask=page.getByPlaceholder('Ask about DriveNest');
   await ask.fill("What's next?");await ask.press('Enter');
   await page.getByText(/Check DriveNest supplier rates/).waitFor();
   await ask.fill('Draft a video script for a V410 scanner');await ask.press('Enter');
   await page.getByText('Save to Marketing',{exact:true}).click();
   await page.getByText('Draft saved',{exact:true}).waitFor();
   assert.equal(records.marketing.items.length,1);assert.equal(await page.getByText('Management',{exact:true}).count(),0);
   await ask.fill('Show my trading and personal files');await ask.press('Enter');
   await page.getByText('I can only assist with DriveNest Auto Care.',{exact:false}).waitFor();
   assert.equal(await page.locator('body').evaluate(b=>b.scrollWidth>innerWidth+2),false);
   console.log('DriveNest mobile chat + scoped task lookup + save draft + restricted topics passed');
  }else{
   const openMemory=async()=>{if(viewport.width<600)await page.locator('#menu').click();await page.locator('#rail button').filter({hasText:/Memory/}).first().click();await page.getByText('Refresh notes',{exact:true}).waitFor()};
   await openMemory();
   if(viewport.width>600){
     await page.getByText('New',{exact:true}).click();await page.locator('#subject').fill('Voice note');await page.locator('#bodytext').fill('Prefer brief replies in British English.');
     await page.locator('#saveAccount').click();await page.locator('#editor').waitFor({state:'hidden'});
     assert.equal(saves,1);assert.equal(state.memory.length,1);assert.equal(await page.evaluate(()=>localStorage.jarvisGlass.includes('Prefer brief replies')),false);
     await page.evaluate(async()=>{await api('speech/synthesize',{text:'Ready.'});await api('speech/synthesize',{text:'Ready.'})});assert.equal(soundCalls,1);
     await page.locator('#ask').fill('Show my open tasks');await page.locator('#ask').press('Enter');await page.locator('#reply').getByText(/Check open requests/).waitFor();
     await page.locator('#ask').fill('Show my Buxme video');await page.locator('#ask').press('Enter');await page.locator('#titlebar').getByText('Marketing',{exact:true}).waitFor();
     assert.equal(videoReads,1);
     console.log('Owner desktop save + actual status routes + one speech fetch for two identical replies passed');
   }else{
     await page.locator('#memorybar button').filter({hasText:'Browse'}).click();
     await page.getByText(/Voice note · Vault pending/).click();assert.equal(await page.locator('#bodytext').inputValue(),'Prefer brief replies in British English.');
     assert.equal(await page.locator('#save').isVisible(),false);await page.locator('#bodytext').fill('Prefer concise answers in British English.');await page.locator('#saveAccount').click();
     await page.locator('#editor').waitFor({state:'hidden'});assert.equal(saves,2);assert.equal(state.memory.length,1);assert.equal(state.memory[0].supersedes,state.memory[0].id);
     assert.equal(await page.locator('body').evaluate(b=>b.scrollWidth>innerWidth+2),false);
     console.log('Independent mobile context recalled and revised same note with no duplicate');
   }
  }
  assert.deepEqual(errors,[]);await ctx.close();
 };
 try{await windowTest({width:1440,height:900});await windowTest({width:390,height:844});await windowTest({width:390,height:844},true);console.log({reads,saves,videoReads,soundCalls,errors})}
 catch(e){console.log({errors,reads,saves,videoReads,soundCalls});throw e}finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,700));process.exitCode=1});
