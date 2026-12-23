"""Render verified human-footage Buxme shorts from local assets; never calls paid APIs.
Usage: python render_human.py manifest.json output.mp4
Manifest paths relative to manifest; scenes are pre-cleared video or still assets.
Receipt is review-only until a human/agent explicitly checks footage, voice and accuracy.
"""
import argparse
import hashlib
import json
import math
import subprocess
import tempfile
from pathlib import Path

FPS = 25
W, H = 720, 1280
def probe(p):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(p)
    ]))
def hash_file(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()
def require(ok, why):
    if not ok:
        raise ValueError(why)
def stamp(t):
    cs = round(t * 100)
    m, cs = divmod(cs, 6000)
    h, m = divmod(m, 60)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02}:{s:02}.{cs:02}"
def ass_text(s):
    # Prevent formatting instructions in narrative or captions.
    require(isinstance(s, str) and 0 < len(s) <= 90, "Invalid caption length")
    require(not any(c in s for c in ("{", "}", "\\", "\r")), "Unsafe caption")
    return s.replace("\n", r"\N")
def render(manifest_path, out):
    manifest_path = Path(manifest_path).resolve()
    out = Path(out).resolve()
    require(not out.exists(), "Refusing to overwrite an existing slot")
    b = json.loads(manifest_path.read_text(encoding="utf-8"))
    require(b.get("brand") == "Buxme", "Only Buxme supported")
    require(3 <= len(b["scenes"]) <= 8, "Need 3–8 scenes")
    assets = []
    def asset(a, kind):
        p = (manifest_path.parent / a["file"]).resolve()
        require(p.is_file(), "Missing local asset")
        require(bool(a.get("source")) and bool(a.get("rights_evidence")), "Missing source/rights evidence")
        require(a.get("sha256") == hash_file(p), "Asset hash mismatch")
        require(a.get("commercial_verified") is True or b.get("review_only") is True,
                "Commercial rights not verified; review-only required")
        assets.append({"kind":kind, "source":a["source"], "rights_evidence":a["rights_evidence"],
                       "commercial_verified":a.get("commercial_verified") is True, "sha256":a["sha256"]})
        return p
    audio = asset(b["narration"], "narration")
    require(any(s["codec_type"] == "audio" for s in probe(audio)["streams"]), "Audio required")
    require(b["narration"].get("voice") and b["narration"].get("provider"), "Voice provenance required")
    scenes = b["scenes"]
    require(sum(s["kind"] == "footage" for s in scenes) >= 2, "Two live-action shots required")
    require(any(s["kind"] == "app" for s in scenes) and scenes[-1]["kind"] == "cta",
            "Actual app visual and final CTA required")
    frames = [round(float(s["seconds"])*FPS) for s in scenes]
    require(all(25 <= f <= 200 for f in frames), "Scene duration out of range")
    total = sum(frames)/FPS
    require(15 <= total <= 25, "Total duration outside 15–25 seconds")
    audioduration = float(probe(audio)["format"]["duration"])
    require(total-4 <= audioduration <= total+.15, "Narration timing mismatches edit")
    captions = []
    last = 0
    for c in b["captions"]:
        start,end = float(c["start"]),float(c["end"])
        require(math.isfinite(start) and math.isfinite(end) and last <= start < end <= total+.01,
                "Caption times overlap or exceed duration")
        captions.append(f"Dialogue: 0,{stamp(start)},{stamp(end)},Caption,,0,0,0,,{ass_text(c['text'])}")
        last = end
    require(len(captions)>=4 and b["captions"][0]["start"] <= .5 and last >= total-2,
            "Captions must span the edit")
    args = ["ffmpeg","-v","error","-nostdin","-y","-filter_complex_threads","2"]
    filters=[]
    for i,(s,n) in enumerate(zip(scenes,frames)):
        kind=s["kind"]
        require(kind in ("footage","app","cta"), "Unsupported scene")
        p = asset(s,kind)
        streams=probe(p)["streams"]
        require(any(x["codec_type"]=="video" for x in streams), "Missing visual stream")
        if kind=="footage":
            start=float(s.get("start",0))
            require(math.isfinite(start) and start>=0 and float(probe(p)["format"]["duration"]) >= start+n/FPS-.04,
                    "Footage too short")
            args += ["-ss",str(start),"-i",str(p)]
        else:
            args += ["-loop","1","-framerate",str(FPS),"-i",str(p)]
        mode="increase" if kind=="footage" else "decrease"
        crop=f"crop={W}:{H}" if kind=="footage" else f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=0x101c34"
        filters.append(f"[{i}:v]fps={FPS},scale={W}:{H}:force_original_aspect_ratio={mode},{crop},setsar=1,trim=end_frame={n},setpts=PTS-STARTPTS,format=yuv420p[v{i}]")
    args += ["-i",str(audio)]
    with tempfile.TemporaryDirectory() as tmp:
        p=Path(tmp)
        ass = """[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 0
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,DM Sans,48,&H00FFFFFF,&H000000FF,&H00090C16,&H80090C16,-1,0,0,0,100,100,0,0,1,3.5,2,2,58,58,240,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
        (p/"caption.ass").write_text(ass+"\n".join(captions)+"\n",encoding="utf-8")
        filters.append("".join(f"[v{i}]" for i in range(len(scenes)))+
                       f"concat=n={len(scenes)}:v=1:a=0,subtitles=caption.ass[v]")
        tempout=p/"video.mp4"
        args += ["-filter_complex",";".join(filters),"-map","[v]","-map",f"{len(scenes)}:a:0",
                 "-af","apad","-t",str(total),"-c:v","libx264","-preset","fast","-crf","19",
                 "-threads","3","-c:a","aac","-b:a","128k","-movflags","+faststart",str(tempout)]
        subprocess.run(args,check=True,cwd=p)
        result=probe(tempout)
        v=next(x for x in result["streams"] if x["codec_type"]=="video")
        require(v["width"]==W and v["height"]==H and v["codec_name"]=="h264","Invalid video")
        require(any(x["codec_type"]=="audio" and x["codec_name"]=="aac" for x in result["streams"]), "Missing AAC")
        require(abs(float(result["format"]["duration"])-total)<.12,"Incomplete render")
        subprocess.run(["ffmpeg","-v","error","-i",str(tempout),"-f","null","-"],check=True)
        # exclusive create to avoid replacing another run's slot
        with out.open("xb") as dest, tempout.open("rb") as src:
            import shutil
            shutil.copyfileobj(src,dest)
    receipt={"video":str(out),"sha256":hash_file(out),"seconds":total,"resolution":[W,H],
             "assets":assets,"voice":b["narration"]["voice"],"provider":b["narration"]["provider"],
             "paid_api_calls":0,"commercial_rights_recorded":all(a["commercial_verified"] for a in assets),
             "publish_ready":False,"required_next_step":"Inspect complete edit and commercial rights; check exact publishing slot."}
    print(json.dumps(receipt,ensure_ascii=False))
if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("manifest"); p.add_argument("output")
    args=p.parse_args()
    render(args.manifest,args.output)
