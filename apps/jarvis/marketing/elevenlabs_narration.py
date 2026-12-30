"""Bounded one-request narration. No retries, no overages, no credential logging."""
from pathlib import Path
from datetime import datetime, timezone
from urllib.request import Request, urlopen
import base64, json, os, wave, math

API="https://api.elevenlabs.io/v1/"
VOICE="JBFqnCBsd6RMkjVDRZzb"  # George, stock narrating voice
MODEL="eleven_multilingual_v2"
PAID_TIERS={"starter","creator","pro","scale","business","enterprise"}
DAILY_CHAR_CAP=600
MONTHLY_CHAR_CAP=6000
MAX_CHARS=400
RESERVE=1000

def check(ok, message):
    if not ok: raise ValueError(message)

def key(queue=None):
    k=os.environ.get("ELEVENLABS_API_KEY","").strip()
    if not k and queue is not None:
        private=Path(queue).parent/".env"
        if private.is_file():
            matches=[line.partition("=")[2].strip() for line in private.read_text(encoding="utf-8-sig").splitlines()
                if line.partition("=")[0].strip()=="ELEVENLABS_API_KEY"]
            check(len(matches)<=1,"Duplicate ElevenLabs credential configuration")
            if matches:k=matches[0].strip('"').strip("'")
    check(bool(k),"ElevenLabs API credential not configured")
    return k

def call(k,path,body=None):
    req=Request(API+path,data=None if body is None else json.dumps(body).encode(),
        headers={"xi-api-key":k,"Accept":"application/json","Content-Type":"application/json"})
    try:
        with urlopen(req,timeout=45) as r:
            raw=r.read(8_000_001)
            check(len(raw)<=8_000_000,"ElevenLabs response too large")
            return json.loads(raw)
    except Exception as e:
        raise RuntimeError("ElevenLabs request unavailable; no automatic retry") from None

def verify_subscription(s,chars):
    check(s.get("tier") in PAID_TIERS and s.get("status")=="active",
        "Active commercially eligible ElevenLabs subscription not verified")
    check(type(s.get("max_credit_limit_extension")) is int and s["max_credit_limit_extension"]==0,
        "ElevenLabs usage-based overage must be disabled")
    used,limit=s.get("character_count"),s.get("character_limit")
    check(type(used) is int and type(limit) is int and 0<=used<=limit and limit-used>=2*chars+RESERVE,
        "Insufficient verified included ElevenLabs credits")
    return {"tier":s["tier"],"remaining_before":limit-used,"overage_disabled":True}

def budget(queue,chars,stamp):
    day=stamp[:10]; month=stamp[:7]; daily=monthly=0
    for marker in Path(queue).glob("*/elevenlabs-attempt.json"):
        try:
            x=json.loads(marker.read_text(encoding="utf-8"))
            t=x["at"]; n=x["chars"]
            check(type(n) is int and 0<n<=MAX_CHARS,"Malformed narration attempt")
            check(isinstance(t,str) and len(t)>=10,"Malformed narration attempt")
        except Exception:
            raise ValueError("Unknown narration attempt; reconcile before generation") from None
        if t.startswith(month): monthly+=n
        if t.startswith(day): daily+=n
    check(daily+chars<=DAILY_CHAR_CAP and monthly+chars<=MONTHLY_CHAR_CAP,
        "Local narration allowance reached")

def timed_captions(cues,audio_result):
    text=" ".join(cues); a=audio_result.get("alignment")
    check(isinstance(a,dict),"Narration alignment missing")
    c=a.get("characters"); starts=a.get("character_start_times_seconds"); ends=a.get("character_end_times_seconds")
    check(isinstance(c,list) and isinstance(starts,list) and isinstance(ends,list) and
          "".join(c)==text and len(c)==len(starts)==len(ends),"Narration alignment mismatch")
    out=[]; i=0; last=0.
    for cue in cues:
        j=i+len(cue)-1
        start,end=float(starts[i]),float(ends[j])
        check(math.isfinite(start) and math.isfinite(end) and 0<=last<=start<end,"Invalid narration alignment")
        out.append(dict(start=round(start,3),end=round(end,3),text=cue))
        last=end;i=j+2
    return out

def generate(cues,work,queue,*,api=call,clock=lambda:datetime.now(timezone.utc).isoformat()):
    check(len(cues)==4 and all(isinstance(x,str) and 1<=len(x)<=80 and x==x.strip() for x in cues),"Invalid narration cues")
    text=" ".join(cues);chars=len(text);check(chars<=MAX_CHARS,"Narration character cap")
    work=Path(work);marker=work/"elevenlabs-attempt.json";audio=work/"narration.wav"
    check(not marker.exists() and not audio.exists(),"Narration attempt already exists; reconcile")
    k=key(queue);stamp=clock();budget(queue,chars,stamp)
    verified=verify_subscription(api(k,"user/subscription"),chars)
    # Reserve before the external request. Any timeout/crash is held, never retried.
    with marker.open("x",encoding="utf-8") as f:
        json.dump({"at":stamp,"chars":chars,"state":"attempted",**verified},f)
        f.flush();os.fsync(f.fileno())
    result=api(k,f"text-to-speech/{VOICE}/with-timestamps?output_format=pcm_22050",{
        "text":text,"model_id":MODEL,"voice_settings":{"stability":.48,"similarity_boost":.75,"style":.15,"use_speaker_boost":True}})
    caps=timed_captions(cues,result)
    raw=base64.b64decode(result["audio_base64"],validate=True)
    check(len(raw)%2==0 and 11*44100<=len(raw)<=25*44100,"Narration audio duration unsuitable")
    secs=len(raw)/44100
    check(caps[-1]["end"]<=secs+.05,"Caption exceeds narration")
    total=round(max(15,secs+.35)*25)/25
    check(total<=25 and caps[-1]["end"]>=total-2 and caps[0]["start"]<=.5,"Narration too short or long")
    with audio.open("xb") as f:
        with wave.open(f,"wb") as w:
            w.setparams((1,2,22050,0,"NONE","not compressed"));w.writeframes(raw)
    receipt=work/"elevenlabs-receipt.json"
    with receipt.open("x",encoding="utf-8") as f:
        json.dump({"state":"generated","at":stamp,"chars":chars,"voice":VOICE,"model":MODEL,**verified,"extra_spend_authorized":False},f)
    return audio,caps,total
