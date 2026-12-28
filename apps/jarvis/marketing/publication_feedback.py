"""Enrich only already signed-and-recorded published jobs; no provider writes or calls."""
import json, re, os
from datetime import datetime
from pathlib import Path
def enrich(root):
    root=Path(root);updated=0
    def read(p):return json.loads(p.read_text(encoding="utf-8-sig"))
    for p in sorted((root/"queue").glob("????-??-??-??.json")):
        j=read(p)
        if j.get("state")!="published" or j.get("slot")!=p.stem:continue
        work=root/"queue"/p.stem; mp=work/"native-publication.json";rp=work/"provider-draft-receipt.json"
        if not mp.exists() or not rp.exists():continue
        m,r=read(mp),read(rp); ds=r.get("response",{}).get("destinations",[])
        if m.get("state")!="completed" or r.get("state")!="draft_saved" or r.get("sha256")!=j.get("sha256") or not j.get("sha256") or len(ds)!=1:continue
        if any(not r.get(k) or m.get(k)!=r.get(k) for k in ("postId","revision","publicationId")):continue
        if ds[0].get("platform")!="INSTAGRAM" or ds[0].get("publicationId")!=m["publicationId"]:continue
        pid=m.get("platformPostId")
        if not isinstance(pid,str) or not re.fullmatch(r"[0-9]{5,30}",pid):continue
        if j.get("platform_post_id") not in (None,pid) or j.get("platform") not in (None,"INSTAGRAM"):continue
        try:
            observed=datetime.fromisoformat(m["at"].replace("Z","+00:00"))
            if observed.tzinfo is None:continue
        except (KeyError,ValueError,AttributeError):continue
        fields=dict(platform="INSTAGRAM",platform_post_id=pid,published_observed_at=observed.isoformat())
        if all(j.get(k)==v for k,v in fields.items()):continue
        j.update(fields);temp=p.with_suffix(".feedback-tmp");temp.write_text(json.dumps(j,indent=2),encoding="utf-8");os.replace(temp,p);updated+=1
    return updated
