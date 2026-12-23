import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const glass=JSON.parse(readFileSync(new URL('../../../lib/jarvis/glass.json',import.meta.url),'utf8')).html;
const legacy=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const expression=glass.match(/const gb=(voices\.find[\s\S]*?voices\[0\]);if\(!gb\)/)?.[1];
const fn=legacy.match(/function pickBritishVoice\(\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(expression);assert.ok(fn);
const google={name:'Google UK English Male',lang:'en-GB'};
const george={name:'Microsoft George - English (United Kingdom)',lang:'en-GB'};
const daniel={name:'Daniel',lang:'en-GB'};
test('both existing playback paths prefer George, then Daniel, and retain the working Google fallback',()=>{
 for(const list of [[google,daniel,george],[google,daniel],[google]]){
  const chosen=list.at(-1);
  assert.equal(vm.runInNewContext(expression,{voices:list}),chosen);
  assert.equal(vm.runInNewContext(fn+'\npickBritishVoice()',{window:{speechSynthesis:{getVoices:()=>list}}}),chosen);
 }
});
