import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {pendingNotes,noteAckBytes,acknowledgeNote} from '../lib/approved-memory.mjs';
import {glassChat} from '../lib/glassChat.mjs';
import {createStore} from '../lib/store.mjs';

test('owner-approved note is saved, signed, owner-isolated, and retrieved after restart',async t=>{
 const dir=await mkdtemp(join(process.env.JARVIS_TEST_ROOT||tmpdir(),'jarvis-memory-e2e-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const env={JARVIS_PC_PUBLIC_KEY:Buffer.from(publicKey.export({type:'spki',format:'pem'})).toString('base64')};
 const owner='fixture-owner',when=new Date('2026-12-29T14:00:00Z'),day='2026-12-29';
 const store=createStore(join(dir,'state'));
 const message='Prefer concise morning business reports.';
 const invoke=(store,text)=>glassChat({owner,body:{text},store,env,now:()=>when,fetchImpl:()=>{throw Error('No provider calls')}});
 assert.match((await invoke(store,'Remember that '+message)).reply,/Saved/);
 const initial=await store.read(day);
 assert.equal(pendingNotes(initial,'another-owner').length,0);
 const [note]=pendingNotes(initial,owner);
 assert.equal(note.text,message);assert.equal(note.supersedes,null);
 const json=(value,status=200)=>({value,status});
 const sig=sign(null,noteAckBytes(owner,note),privateKey).toString('base64');
 const wrongSig=sign(null,noteAckBytes('another-owner',note),privateKey).toString('base64');
 const ack=(signature,who=owner)=>acknowledgeNote({body:{id:note.id,signature},owner:who,store,day,env,json});
 assert.equal((await ack(wrongSig)).status,403);
 assert.equal((await ack(sig,'another-owner')).status,409);
 assert.match((await invoke(store,'Recall memory: morning')).reply,/sync pending/);
 if(process.env.JARVIS_APPROVED_NOTES_MODULE){
  const {saveApprovedNote,reconcileApprovedNotes}=await import(pathToFileURL(process.env.JARVIS_APPROVED_NOTES_MODULE).href);
  const root=join(dir,'local-vault'),namespace='a'.repeat(64);
  const first=saveApprovedNote({root,namespace,note});assert.equal(first.verified,true);
  const repeat=saveApprovedNote({root,namespace,note});assert.deepEqual(repeat,first);
  const markdown=await readFile(join(root,namespace,'Vault','approved-'+note.id+'.md'),'utf8');
  assert.match(markdown,/Prefer concise morning business reports/);
  assert.throws(()=>saveApprovedNote({root,namespace,note:{...note,text:'changed note text'}}),/conflict/i);
  reconcileApprovedNotes({root,namespace,ids:[note.id]});
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(root,namespace,'index.sqlite'));try{
   assert.equal(db.prepare('select active from approved_note_visibility where id=?').get(note.id).active,1);
  }finally{db.close()}
  reconcileApprovedNotes({root,namespace,ids:[]});
  const reopened=new DatabaseSync(join(root,namespace,'index.sqlite'));try{
   assert.equal(reopened.prepare('select active from approved_note_visibility where id=?').get(note.id).active,0);
   assert.equal(reopened.prepare('select sha from approved_notes where id=?').get(note.id).sha,first.sha);
  }finally{reopened.close()}
 }
 assert.equal((await ack(sig)).status,200);
 const restarted=createStore(join(dir,'state'));
 assert.equal(pendingNotes(await restarted.read(day),owner).length,0);
 assert.match((await invoke(restarted,'Recall memory: morning')).reply,/Obsidian sync verified/);
});