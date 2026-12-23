import assert from 'node:assert/strict';
import test from 'node:test';
import {searchBusinesses,searchRoute,industryFor} from '../lib/discover.mjs';
const now=new Date('2026-12-22T21:00:00Z'),industry=industryFor(now);
const node=(id,name,tags={})=>({type:'node',id,tags:{name,[industry.key]:industry.value,'addr:housenumber':'15','addr:street':'Main Street','addr:city':'Fixture',...tags}});
const fixture=[node(1,'Known Site',{email:'office@fixture.test',website:'https://site.fixture.test'}),node(2,'No Email'),node(3,'Conflicting Website',{email:'info@fixture.test',website:'none','contact:website':'https://existing.fixture.test'}),node(4,'Candidate One',{'contact:email':'sales@fixture.test'}),node(5,'Candidate Two',{email:'other@fixture.test'})];
function fake({search='result__a&uddg='+encodeURIComponent('https://www.yelp.com/biz/fixture'),elements=fixture}={}){
 const calls=[];
 async function fetchImpl(url,o={}){
  calls.push({url:String(url),body:o.body});
  if(String(url).includes('nominatim'))return {ok:true,json:async()=>[{type:'city',boundingbox:['33','33.1','-84.2','-84.1']}]};
  if(String(url).includes('overpass'))return {ok:true,json:async()=>({elements})};
  if(String(url).includes('duckduckgo'))return {ok:true,text:async()=>search};
  throw Error('Unexpected request '+url);
 }
 return {calls,fetchImpl};
}
test('scheduled research filters public email and no site at source, revalidates, and stops after one eligible prospect',async()=>{
 const f=fake();const r=await searchBusinesses({area:'Fixture, Georgia',now,fetchImpl:f.fetchImpl,salesOnly:true,deadline:Date.now()+10000});
 const q=decodeURIComponent(f.calls.find(x=>x.url.includes('overpass')).body);
 for(const key of ['["email"]','["contact:email"]','[!"website"]','[!"contact:website"]','[!"url"]'])assert(q.includes(key),key);
 assert.equal(r.prospects.length,1);assert.equal(r.prospects[0].name,'Candidate One');assert.equal(r.prospects[0].email,'sales@fixture.test');
 assert.equal(f.calls.filter(x=>x.url.includes('duckduckgo')).length,1);
});
test('blocked or bare search template is not sales evidence and no extra broad lookup occurs',async()=>{
 const f=fake({search:'result__a'});const r=await searchBusinesses({area:'Fixture, Georgia',now,fetchImpl:f.fetchImpl,salesOnly:true,deadline:Date.now()+10000});
 assert.equal(r.prospects.length,0);
 assert(f.calls.filter(x=>x.url.includes('overpass')).every(x=>decodeURIComponent(x.body).includes('[!"website"]')));
});
test('expired scheduled deadline makes no external calls',async()=>{
 const f=fake();const r=await searchRoute({areas:['Fixture, Georgia'],now,fetchImpl:f.fetchImpl,salesOnly:true,deadline:Date.now()-1});
 assert.equal(r.prospects.length,0);assert.equal(f.calls.length,0);
});
test('a matching existing site is never an outreach prospect',async()=>{
 const f=fake({search:'result__a&uddg='+encodeURIComponent('https://existing.fixture.test/')});
 const fetchImpl=async(url,o)=>String(url).includes('existing.fixture.test')?{ok:true,url:String(url),headers:{get:()=> 'text/html'},text:async()=> 'Candidate One 15 Main Street'}:f.fetchImpl(url,o);
 const r=await searchBusinesses({area:'Fixture, Georgia',now,fetchImpl,salesOnly:true,deadline:Date.now()+10000});
 assert(!r.prospects.some(p=>p.name==='Candidate One'));assert(r.checked.some(p=>p.name==='Candidate One'));
});
