"""Local, pinned Kokoro narration. Never calls a paid API or publishes."""
import hashlib, json, math, os, subprocess, sys, wave
from pathlib import Path

MODEL="kokoro-v1.0.int8.onnx"
VOICES="voices-v1.0.bin"
PINS={MODEL:"ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c",
      VOICES:"bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"}
VOICE="bm_george"
LANG="en-gb"
RATE=24000
SOURCE="https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1"
RIGHTS="Kokoro-82M Apache-2.0 model and stock voices; kokoro-onnx MIT; https://huggingface.co/hexgrad/Kokoro-82M"

def check(ok,reason):
    if not ok: raise ValueError(reason)

def engine_dir(cfg):
    return Path(cfg["kokoro_dir"]).resolve()

def available(cfg):
    root=engine_dir(cfg)
    check((root/"venv"/"Scripts"/"python.exe").is_file(),"Kokoro isolated runtime unavailable")
    for name,sha in PINS.items():
        p=root/name
        check(p.is_file(),"Kokoro model unavailable")
        with p.open("rb") as f: actual=hashlib.file_digest(f,"sha256").hexdigest()
        check(actual==sha,"Kokoro release digest mismatch")
    return root

def validate_cues(cues):
    check(isinstance(cues,list) and len(cues)==4 and all(isinstance(s,str) and 1<=len(s)<=80 and s==s.strip() for s in cues),"Four short cues required")

def assemble(cues,synthesize):
    """Synthesis returns mono int16 PCM bytes and its sample rate."""
    validate_cues(cues)
    parts=[];captions=[];cursor=0
    for i,cue in enumerate(cues):
        pcm,rate=synthesize(cue)
        check(rate==RATE and isinstance(pcm,bytes) and len(pcm)%2==0 and len(pcm)>=RATE//2,"Invalid local voice samples")
        frames=len(pcm)//2
        check(frames<=RATE*10,"Narration cue too long")
        start=cursor/RATE
        parts.append(pcm);cursor+=frames
        captions.append({"start":round(start,3),"end":round(cursor/RATE,3),"text":cue})
        if i<len(cues)-1:
            n=round(RATE*.30);parts.append(b"\0\0"*n);cursor+=n
    raw=b"".join(parts)
    secs=cursor/RATE
    total=math.ceil(max(15,secs+.35)*25)/25
    check(15<=total<=25 and captions[-1]["end"]>=total-2,"Narration duration outside 15–25-second edit")
    return raw,captions,total

def synthesize_worker(root,inp,out):
    import numpy as np
    from kokoro_onnx import Kokoro
    cues=json.loads(inp.read_text(encoding="utf-8"))
    validate_cues(cues)
    model=Kokoro(str(root/MODEL),str(root/VOICES))
    def synth(cue):
        samples,rate=model.create(cue,voice=VOICE,speed=.95,lang=LANG)
        samples=np.asarray(samples,dtype=np.float32)
        check(samples.ndim==1 and np.all(np.isfinite(samples)) and np.max(np.abs(samples))>.01,"Silent/invalid synthesized audio")
        pcm=(np.clip(samples*.8,-1,1)*32767).astype("<i2").tobytes()
        return pcm,rate
    raw,caption,total=assemble(cues,synth)
    audio=out/"narration.wav"
    with audio.open("xb") as f:
        with wave.open(f,"wb") as w:
            w.setparams((1,2,RATE,0,"NONE","not compressed"));w.writeframes(raw)
    meta={"voice":VOICE,"provider":"Kokoro local","model":MODEL,"source":SOURCE,"rights_evidence":RIGHTS,
          "model_pins":PINS,"captions":caption,"total":total,"paid_api_calls":0}
    with (out/"kokoro-receipt.json").open("x",encoding="utf-8") as f:json.dump(meta,f)

def generate(cues,work,cfg):
    validate_cues(cues);root=available(cfg);work=Path(work).resolve()
    check(not (work/"narration.wav").exists() and not (work/"kokoro-receipt.json").exists(),"Existing voice artifact; reconcile")
    inp=work/"kokoro-cues.json"
    with inp.open("x",encoding="utf-8") as f:json.dump(cues,f)
    env=os.environ.copy();env.update(HF_HUB_OFFLINE="1",TRANSFORMERS_OFFLINE="1",ONNX_PROVIDER="CPUExecutionProvider")
    # Isolated runtime, never upgrades the existing JARVIS Python dependency set.
    r=subprocess.run([str(root/"venv"/"Scripts"/"python.exe"),str(Path(__file__).resolve()),"--worker",str(root),str(inp),str(work)],
                     env=env,timeout=180,capture_output=True,text=True)
    if r.returncode:raise RuntimeError("Local Kokoro synthesis failed: "+r.stderr[-400:])
    audio=work/"narration.wav"
    meta=json.loads((work/"kokoro-receipt.json").read_text(encoding="utf-8"))
    check(meta["voice"]==VOICE and meta["model_pins"]==PINS and meta["paid_api_calls"]==0,"Voice receipt mismatch")
    check([c["text"] for c in meta["captions"]]==cues,"Caption identity mismatch")
    with wave.open(str(audio),"rb") as w:
        check((w.getnchannels(),w.getsampwidth(),w.getframerate())==(1,2,RATE),"Voice audio verification failed")
        check(13<=w.getnframes()/RATE<=25,"Voice audio duration invalid")
    return audio,meta["captions"],meta["total"]

if __name__=="__main__":
    check(len(sys.argv)==5 and sys.argv[1]=="--worker","Internal worker only")
    synthesize_worker(Path(sys.argv[2]),Path(sys.argv[3]),Path(sys.argv[4]))
