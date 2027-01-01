import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {ownerNotes} from '../lib/owner-notes.mjs'
import {pendingNotes} from '../lib/approved-memory.mjs'
const owner='2062b2b2-f80f-4782-be2d-e0da8d0755c8'
test('explicit owner review only, exact revision, isolated, pending signed sync',async()=>{
 const note={id:randomUUID(),text:'Truck notes',at:new Date().toISOString()}
 const state={memory:[note,{...note,id:randomUUID(),owner:'someone'},{...note,id:randomUUID(),text:'password example'}]}
 const store={mode:'supabase',read:async()=>state,update:async(d,f)=>{f(state);return state}}
 const run=(b,userId=owner,review=true)=>ownerNotes({request:{method:b?'POST':'GET',headers:new Headers(review?{'x-jarvis-legacy':'review','x-jarvis-client':'dashboard'}:{})},access:{buxme:'required',userId},store,json:(data,status)=>({data,status}),readJson:async()=>b})
 assert.equal((await run(null,'other')).status,403)
 assert.equal((await run(null,owner,false)).data.legacy,undefined)
 const {legacy}= (await run()).data
 assert.equal(legacy.length,1)
 const action={action:'adopt',id:note.id,revision:legacy[0].revision}
 assert.equal((await run(action,'other')).status,403)
 assert.equal((await run(action,owner,false)).status,403)
 note.text='changed'
 assert.equal((await run(action)).status,409)
 note.text='Truck notes'
 const saved=await run(action)
 assert.equal(saved.data.legacy.length,0)
 assert.equal(saved.data.notes[0].synced,false)
 assert.equal(pendingNotes(state,owner).length,1)
 assert.equal((await run(action)).status,409)
 assert.equal(state.memory.length,3)
 assert.equal(note.at,legacy[0].at)
})
