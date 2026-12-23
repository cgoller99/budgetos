"""Bounded Windows marketing queue: local previews only, never publishes.
One job per run. A crash leaves an interrupted job held for inspection.
Settings and job manifests remain on the Windows host, never in Git."""
import hashlib, io, json, os, sys, wave, subprocess, traceback
from pathlib import Path
from datetime import datetime, timezone, timedelta
import msvcrt

root = Path(__file__).resolve().parent
queue = root / "queue"
queue.mkdir(exist_ok=True)
def now(): return datetime.now(timezone.utc).isoformat()
def read(p): return json.loads(p.read_text(encoding="utf-8-sig"))
def save(p, d):
    tmp = p.with_suffix(p.suffix+".tmp")
    tmp.write_text(json.dumps(d, indent=2), encoding="utf-8")
    os.replace(tmp,p)
def digest(p):
    with Path(p).open("rb") as f: return hashlib.file_digest(f,"sha256").hexdigest()
def event(state, **kw):
    save(root/"queue-health.json",dict(time=now(),state=state,actor="jarvis-windows-queue",paid_api_calls=0,**kw))
def asset(a):
    p=Path(a["file"])
    if not p.is_file() or digest(p)!=a["sha256"] or not a["commercial_verified"]:
        raise ValueError("Asset missing, changed, or rights not verified")
    return a.copy()

def render(job, p, cfg):
    work=queue/job["slot"]
    work.mkdir(exist_ok=True)
    out=work/"preview.mp4"
    if out.exists(): raise ValueError("Existing preview; manual reconciliation required")
    visuals=[asset(a) for a in cfg["visuals"]]
    voice=Path(cfg["voice_dir"])
    for fname,h in cfg["voice_pins"].items():
        if digest(voice/fname)!=h: raise ValueError("Voice model pin mismatch")
    sys.path.insert(0,str(voice/"vendor"))
    from piper_tts import PiperVoice,SynthesisConfig
    v=PiperVoice.load(voice/"en_US-joe-medium.onnx",use_cuda=False)
    cues=job["cues"]
    if len(cues)!=4 or any(not 1<=len(x)<=80 for x in cues): raise ValueError("Four short cues required")
    clips=[]; captions=[]; cursor=0
    for cue in cues:
        buf=io.BytesIO()
        with wave.open(buf,"wb") as wav:
            v.synthesize_wav(cue,wav,syn_config=SynthesisConfig(volume=.70))
        buf.seek(0)
        with wave.open(buf,"rb") as f:
            if (f.getnchannels(),f.getsampwidth(),f.getframerate())!=(1,2,22050): raise ValueError("Unexpected voice format")
            n=f.getnframes(); samples=f.readframes(n)
        start=cursor/22050
        clips.append(samples)
        cursor+=n
        captions.append(dict(start=round(start,3),end=round(cursor/22050,3),text=cue))
        clips.append(b"\0\0"*3307); cursor+=3307
    t=round(max(16,cursor/22050+.4)*25)/25
    if t>25 or captions[-1]["end"]<t-2: raise ValueError("Narration length unsuitable for edit")
    audio=work/"narration.wav"
    with wave.open(str(audio),"wb") as f:
        f.setparams((1,2,22050,0,"NONE","not compressed"))
        f.writeframes(b"".join(clips))
    secs=[round(t*.25*25)/25]*3; secs.append(round(t-sum(secs),2))
    scenes=[dict(a,seconds=s) for a,s in zip(visuals,secs)]
    manifest=dict(brand="Buxme",review_only=True,narration=dict(file=str(audio),provider="Piper local",voice="Joe medium",sha256=digest(audio),source="Pinned local CC0 model",rights_evidence="MODEL_CARD; pinned commercial voice",commercial_verified=True),scenes=scenes,captions=captions)
    save(work/"manifest.json",manifest)
    env=os.environ.copy()
    env["PATH"]=cfg["ffmpeg_dir"]+os.pathsep+env["PATH"]
    temp=root/"tmp"; temp.mkdir(exist_ok=True)
    env.update(TEMP=str(temp),TMP=str(temp))
    result=subprocess.run([sys.executable,cfg["renderer"],str(work/"manifest.json"),str(out)],capture_output=True,text=True,encoding="utf-8",env=env,timeout=240)
    if result.returncode: raise RuntimeError("Renderer failed: "+result.stderr[-700:])
    receipt=json.loads(result.stdout)
    if receipt["sha256"]!=digest(out) or receipt["publish_ready"] or receipt["paid_api_calls"]!=0: raise ValueError("Invalid renderer receipt")
    save(work/"receipt.json",receipt)
    job.update(state="review_required",preview=str(out),sha256=receipt["sha256"],seconds=receipt["seconds"],completed_at=now(),publish_ready=False)
    save(p,job)

def main():
    cfg=read(root/"queue-settings.json")
    # Existing publication is immutable and never enters the render queue.
    receipt=read(root/"native-publish-receipt.json")
    if receipt["state"]!="completed" or receipt["credits"]!=0: raise ValueError("Prior publication receipt not completed")
    # Create upcoming planned slots only, never reuse previously rendered content.
    local=datetime.now()
    day=(local+timedelta(days=1)).date() if local.hour>=16 else local.date()
    for period,hour in (("am",8),("pm",16)):
        if day==local.date() and local.hour>=hour: continue
        sid=f"{day.isoformat()}-{period}"
        p=queue/(sid+".json")
        if not p.exists(): save(p,dict(slot=sid,state="needs_content",created_at=now(),publish_ready=False))
    # Recover interrupted work conservatively, never overwrite an artifact.
    jobs=[]
    for p in sorted(queue.glob("????-??-??-??.json")):
        j=read(p)
        if j["state"]=="rendering":
            j.update(state="interrupted_review",updated_at=now())
            save(p,j)
        if j["state"]=="queued": jobs.append((p,j))
    if not jobs:
        states={}
        for item in queue.glob("????-??-??-??.json"):
            state=read(item)["state"]; states[state]=states.get(state,0)+1
        event("review_required" if states.get("review_required") else "idle",jobs=states,last_verified_publication=receipt["providerStatus"]["destinations"][0]["postUrl"])
        return
    p,j=jobs[0]
    if j["slot"]!=p.stem: raise ValueError("Slot identity mismatch")
    for other in queue.glob("????-??-??-??.json"):
        if other != p and read(other).get("cues")==j.get("cues"):
            j.update(state="blocked",error="Duplicate narration; new concept required")
            save(p,j); event("blocked",slot=j["slot"],error=j["error"]); return
    j.pop("error",None); j.pop("updated_at",None)
    j.update(state="rendering",started_at=now());save(p,j)
    try:
        render(j,p,cfg)
        event("review_required",slot=j["slot"],preview=j["preview"],seconds=j["seconds"])
    except Exception as e:
        j.update(state="blocked",error=str(e)[:1000],updated_at=now());save(p,j)
        event("blocked",slot=j["slot"],error=str(e)[:1000])
        raise

if __name__=="__main__":
    with (root/"queue-run.lock").open("a+b") as lock:
        lock.seek(0)
        if not lock.read(1): lock.write(b"0");lock.flush()
        lock.seek(0)
        try: msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        except OSError: sys.exit(0)
        try: main()
        except Exception as e:
            event("blocked",error=str(e)[:1000])
            raise
