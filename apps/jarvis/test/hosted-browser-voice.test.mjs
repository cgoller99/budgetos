import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRealtimeClient, openBrowserRealtime, prepareBrowserRealtime } from "../public/realtime-voice.mjs";
import { createTurnGate } from "../public/voice-commands.mjs";

test("hosted recognition never sends interim text and cancels an old final when fresh speech arrives", () => {
  const tasks=[], lines=[];
  const gate=createTurnGate(t=>lines.push(t), {finalOnly:true,setTimer(fn){tasks.push(fn);return tasks.length;},clearTimer(){}});
  gate.hear("I wanted to",false);
  assert.equal(tasks.length,0);
  gate.hear("I wanted to ask",true);
  gate.hear("I wanted to ask about",false);
  tasks[0](); // emulate a timer already queued before cancellation
  assert.deepEqual(lines,[]);
  gate.hear("I wanted to ask about settings.",true);
  tasks[1]();
  assert.deepEqual(lines,["I wanted to ask about settings."]);
  const app=readFileSync(new URL("../public/app.js",import.meta.url),"utf8");
  assert.match(app, /createTurnGate\(line => \{[\s\S]*?\}, \{ finalOnly: true \}\)/);
});

test("real browser module resumes audio and requests the microphone in the Talk gesture and cleans up", async () => {
  const transcript=[], old=new Map();
  const fake=(k,value)=>{
    old.set(k,Object.getOwnPropertyDescriptor(globalThis,k));
    Object.defineProperty(globalThis,k,{value,configurable:true,writable:true});
  };
  let trusted=true, sock, resolveMic, stopped=0, close=0;
  const node=()=>({connect(){},disconnect(){}});
  const media={getTracks:()=>[{stop(){stopped++;}}]};
  fake("window",{AudioContext: class {
    state="suspended";
    destination={};
    resume(){ assert.equal(trusted,true); transcript.push("resume"); this.state="running"; }
    close(){ close++; this.state="closed"; }
    createGain(){return {...node(),gain:{value:1}};}
    createMediaStreamSource(stream){ assert.equal(stream,media); return node(); }
    createScriptProcessor(){return node();}
  }});
  fake("navigator",{mediaDevices:{getUserMedia(opts){
    assert.equal(trusted,true);
    assert.equal(opts.audio.echoCancellation,true);
    transcript.push("microphone");
    return new Promise(resolve=>{resolveMic=resolve;});
  }}});
  fake("WebSocket",class { constructor(){sock=this;this.readyState=0;} close(){} send(){} });
  try {
    const pending=prepareBrowserRealtime();
    trusted=false;
    assert.deepEqual(transcript,["resume","microphone"]);
    resolveMic(media);
    const device=await pending.ready;
    const client=openBrowserRealtime({url:"wss://synthetic.invalid",sessionConfig:{}},{device});
    sock.readyState=1; sock.onopen();
    client.stop("interrupt");
    pending.dispose();
    assert.equal(stopped,1);
    assert.equal(close,1);

    trusted=true;
    const interrupted=prepareBrowserRealtime();
    interrupted.dispose();
    resolveMic(media);
    await assert.rejects(interrupted.ready);
    assert.equal(stopped,2);
    assert.equal(close,2);
  } finally {
    for(const [k,desc] of old){if(desc)Object.defineProperty(globalThis,k,desc);else delete globalThis[k];}
  }
});

test("realtime drops microphone input while a renewed socket connects and stops audio on raw speech-start", async () => {
  const sockets=[],queue=[];
  let sendAudio,stops=0;
  const play=()=>{};
  play.stop=()=>stops++;
  const session={id:"first",url:"wss://synthetic.invalid",sessionConfig:{}};
  const client=createRealtimeClient({session,openSocket(){
    const s={readyState:0,sent:[],send(v){assert.equal(this.readyState,1);this.sent.push(JSON.parse(v));},close(){this.readyState=3;}};
    sockets.push(s);return s;
  },onSegment:()=>({...session,id:"next"}),capture(fn){sendAudio=fn;},play,
  schedule(fn){queue.push(fn);return queue.length;},cancel(){}});
  client.start();
  sockets[0].readyState=1;sockets[0].onopen();
  sendAudio("first");
  queue[0]();
  await Promise.resolve();
  assert.equal(sockets.length,2);
  sendAudio("do not send while connecting");
  assert.deepEqual(sockets[1].sent,[]);
  sockets[1].readyState=1;sockets[1].onopen();sendAudio("second");
  assert.deepEqual(sockets[1].sent.map(v=>v.type),["session-update","input-audio-append"]);
  sockets[1].onmessage({data:JSON.stringify({type:"input_audio_buffer.speech_started"})});
  assert.equal(stops,1);
  client.stop("interrupt");
});
