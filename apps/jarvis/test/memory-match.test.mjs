import {test} from 'node:test'
import assert from 'node:assert/strict'
import {glassChat} from '../lib/glassChat.mjs'
import {memoriesForPrompt} from '../lib/brain.mjs'
const memory=[
 {owner:'a',title:'F-250',text:'Use the early truck parts.',synced:true},
 {owner:'a',text:'RC setup for drifting.'},
 {owner:'a',text:'DriveNest supplier research.'},
 {owner:'a',text:'DriveNest suppliers need US stock.',at:'2026-12-30'},
 {owner:'a',text:'My source is saved.'},
 {owner:'b',text:'DriveNest supplier private record.'},
 {owner:'a',text:'DriveNest password example.'}
]
const chat=(text,voice=false)=>glassChat({owner:'a',body:{text,voice},env:{},now:()=>new Date(),store:{readSelected:async(day,paths)=>{assert.deepEqual(paths,['memory']);return {memory}}},fetchImpl:()=>assert.fail('unexpected call')})
test('spoken recall uses one approved note without external calls',async()=>{
 const r=await chat('Hey Jarvis, what do you remember about my Drive Nest supplier?',true)
 assert.equal(r.reply,'DriveNest suppliers need US stock. Open Memory for more.')
 assert.equal(r.model,'')
 const typed=await chat('Search my notes for DriveNest')
 assert.doesNotMatch(typed.reply,/private record|password|source is saved/)
 assert.match(typed.reply,/supplier research/)
})
test('short terms match whole words and vehicle titles',async()=>{
 assert.match((await chat('Recall memory: F 250')).reply,/early truck.*sync verified/)
 assert.equal(memoriesForPrompt(memory,'my RC',1)[0],memory[1])
 assert.equal(memoriesForPrompt(memory,'F‑250',1)[0],memory[0])
 assert.match((await chat('What did I tell you about my sailboat?')).reply,/No matching/)
})
