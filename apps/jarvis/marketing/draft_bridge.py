"""Native Buxme-only provider draft bridge. Never invokes publication.
One upload and one draft per slot, resumes known IDs, stops on uncertain writes.
Run on Windows with the isolated marketing gateway and a verified local preview."""
import argparse, base64, hashlib, http.client, json, os, re, time
from pathlib import Path
from datetime import datetime, timezone
from urllib.request import Request, urlopen, build_opener, HTTPRedirectHandler
from urllib.parse import urlsplit
import msvcrt

ROOT=Path(__file__).resolve().parent
CONFIG=ROOT/"openclaw.json"
BASE={"vidiq_social_account_list","vidiq_social_post_draft_get","vidiq_social_post_status"}
DRAFT_TOOLS={"vidiq_video_upload","vidiq_social_post_draft_create"}
def now():return datetime.now(timezone.utc).isoformat()
def read(p):return json.loads(p.read_text(encoding="utf-8-sig"))
def save(p,obj):
    tmp=p.with_suffix(p.suffix+".tmp")
    tmp.write_text(json.dumps(obj,indent=2),encoding="utf-8")
    os.replace(tmp,p)
def atomic_bytes(p,raw):
    tmp=p.with_suffix(p.suffix+".draft-tmp")
    tmp.write_bytes(raw);os.replace(tmp,p)
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def unwrap(r):
    if not r.get("ok") or r.get("result",{}).get("isError"):raise RuntimeError("Native provider rejected the request")
    x=r["result"];d=x.get("details") or {}
    for v in (x.get("structuredContent"),d.get("structuredContent"),d):
        if isinstance(v,dict) and any(k in v for k in ("status","accounts","postId","uploadId")):return v
    for c in x.get("content",[]):
        if c.get("type")=="text":
            try:return json.loads(c["text"])
            except ValueError:pass
    raise RuntimeError("Unrecognized provider response; reconcile, do not retry writes")
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None
def gcs_url(url):
    u=urlsplit(url)
    if u.scheme!="https" or u.hostname!="storage.googleapis.com" or u.username or u.password or u.port not in (None,443) or not u.path or u.fragment:
        raise ValueError("Unexpected transfer host")
    return url
def transfer_local(r,work,video,receiptpath):
    transfer=read(work/"transfer-private.json")
    # Extract only the provider's encoded data; never evaluate the supplied script.
    m=re.search(r"""['"]([A-Za-z0-9+/=]{100,})['"]\s*$""",transfer.get("command",""))
    if not m:raise ValueError("Unsupported transfer envelope")
    data=json.loads(base64.b64decode(m.group(1),validate=True))
    if set(data)!={"filePath","startUrl","sizeBytes","contentType","uploadId","receipt"}:raise ValueError("Unexpected transfer parameters")
    if Path(data["filePath"]).resolve()!=video.resolve() or data["sizeBytes"]!=video.stat().st_size or data["contentType"]!="video/mp4" or data["uploadId"]!=r["uploadId"] or sha(video)!=r["sha256"]:raise ValueError("Transfer file identity mismatch")
    if not 0<data["sizeBytes"]<=32*1024*1024:raise ValueError("Local review exceeds transfer limit")
    start_url=gcs_url(data["startUrl"])
    opener=build_opener(NoRedirect())
    # Journal before any external write. Do not restart an uncertain session.
    r.update(state="transfer_attempted",updated_at=now());save(receiptpath,r)
    # Use explicit HTTP headers: urllib may add an unsigned form Content-Type.
    # Signed storage initiation must match provider header contract exactly.
    u=urlsplit(start_url)
    conn=http.client.HTTPSConnection(u.hostname,timeout=45)
    try:
        conn.request("POST",u.path+("?" + u.query if u.query else ""),body=b"",headers={"Content-Length":"0","x-goog-resumable":"start","x-upload-content-type":"video/mp4","x-upload-content-length":str(data["sizeBytes"])})
        resp=conn.getresponse()
        if resp.status not in (200,201):
            raw=resp.read(4096).decode("utf-8","replace")
            m=re.search(r"<Code>([A-Za-z0-9]+)</Code>",raw)
            r.update(state="transfer_refused",http_status=resp.status,storage_error=m.group(1) if m else "unknown");save(receiptpath,r)
            raise RuntimeError("Upload initialization refused: HTTP "+str(resp.status)+" "+r["storage_error"])
        session=gcs_url(resp.getheader("Location"))
    finally:
        conn.close()
    save(work/"upload-session-private.json",{"uploadId":r["uploadId"],"session":session})
    binary=video.read_bytes();n=len(binary)
    req=Request(session,data=binary,headers={"Content-Range":f"bytes 0-{n-1}/{n}","Content-Type":"video/mp4"},method="PUT")
    with opener.open(req,timeout=60) as resp:
        if resp.status not in (200,201):raise RuntimeError("Upload not finalized")
    r.update(state="transfer_sent",updated_at=now());save(receiptpath,r)

def start(slot,stage):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}-(am|pm)",slot):raise ValueError("Invalid slot")
    jobpath=ROOT/"queue"/(slot+".json"); job=read(jobpath)
    work=ROOT/"queue"/slot; brief=read(work/"private-draft.json"); video=work/"preview.mp4"
    if job["state"] not in ("review_required","draft_prepared","awaiting_approval") or brief["slot"]!=slot or sha(video)!=job["sha256"] or brief["sha256"]!=job["sha256"]:raise ValueError("Local review artifact changed")
    if not read(work/"receipt.json")["commercial_rights_recorded"]:raise ValueError("Missing commercial rights")
    if brief["caption"]!=job["caption"]:raise ValueError("Caption changed")
    receiptpath=work/"provider-draft-receipt.json"
    r=read(receiptpath) if receiptpath.exists() else dict(slot=slot,state="new",sha256=job["sha256"],actor="jarvis-windows-openclaw")
    if r["sha256"]!=job["sha256"]:raise ValueError("Receipt identity mismatch")
    if r["state"] in ("draft_attempted","upload_attempted","draft_response","transfer_refused"):raise RuntimeError("Prior write outcome uncertain; reconcile manually")
    if r["state"]=="draft_saved":
        print(json.dumps(dict(state=r["state"],postId=r["postId"],revision=r["revision"],publicationId=r["publicationId"])))
        return
    initial=CONFIG.read_bytes();cfg=json.loads(initial.decode("utf-8-sig"))
    gateway=cfg["gateway"];include=cfg["mcp"]["servers"]["vidiq"]["toolFilter"]["include"];allow=cfg["tools"]["allow"]
    if gateway["bind"]!="loopback" or gateway["port"]!=18829 or gateway["auth"]["mode"]!="token":raise ValueError("Unsafe gateway")
    if set(include)!=BASE or any(("vidiq__"+x) not in allow for x in BASE) or any(x.startswith("vidiq__") and x[7:] not in BASE for x in allow):raise ValueError("Unexpected gateway permissions")
    def call(tool,args):
        if tool not in BASE|DRAFT_TOOLS:raise ValueError("Tool not allowed")
        payload=json.dumps(dict(tool="vidiq__"+tool,args=args,sessionKey="main")).encode()
        req=Request("http://127.0.0.1:18829/tools/invoke",data=payload,headers={"Content-Type":"application/json","Authorization":"Bearer "+gateway["auth"]["token"]},method="POST")
        with urlopen(req,timeout=55) as resp:return unwrap(json.load(resp))
    accounts=call("vidiq_social_account_list",{"platform":"INSTAGRAM"})
    matches=[a for a in accounts["accounts"] if a.get("platform")=="INSTAGRAM" and a.get("username")=="buxmeapp" and a.get("canPublish") is True and a.get("connectionActive") is True]
    if len(matches)!=1:raise ValueError("Buxme Instagram identity unavailable")
    account=matches[0]["platformAccountId"]
    # Only Buxme IG is prepared; TikTok creator settings remain unconfirmed.
    if r.get("account") not in (None,account):raise ValueError("Provider account changed")
    r["account"]=account
    backup=ROOT/"draft-config-recovery.json"
    if backup.exists():raise RuntimeError("Previous configuration restoration unconfirmed")
    # Copy configuration privately, restore even on errors. No publication capability is added.
    atomic_bytes(backup,initial)
    try:
        cfg["mcp"]["servers"]["vidiq"]["toolFilter"]["include"]=list(include)+sorted(DRAFT_TOOLS)
        cfg["tools"]["allow"]=list(allow)+["vidiq__"+x for x in sorted(DRAFT_TOOLS)]
        atomic_bytes(CONFIG,json.dumps(cfg,indent=2).encode())
        time.sleep(8)
        if r["state"]=="new":
            r.update(state="upload_attempted",updated_at=now());save(receiptpath,r)
            upload=call("vidiq_video_upload",{"localFile":{"path":str(video),"contentType":"video/mp4","sizeBytes":video.stat().st_size},"title":"Buxme "+job["concept"]})
            uid=upload.get("uploadId")
            if not uid:raise RuntimeError("Upload ID unavailable; reconcile")
            r.update(state="upload_initialized",uploadId=uid);save(receiptpath,r)
            # The transfer command contains a signed URL; save privately and never print it.
            save(work/"transfer-private.json",upload)
            print(json.dumps(dict(state=r["state"],uploadId=uid,provider_status=upload.get("status"),command_present=bool(upload.get("command")))))
            if stage=="init":return
        if stage=="init":return
        if r["state"]=="transfer_attempted":
            if stage!="recover403" or r.get("one_time_recovery_attempted") or (work/"upload-session-private.json").exists():
                raise RuntimeError("Uncertain transfer; manual reconciliation required")
            check=call("vidiq_video_upload",{"uploadId":r["uploadId"]})
            if check.get("status")!="waiting":raise RuntimeError("Existing upload is not waiting; inspect without repeating")
            r.update(state="upload_initialized",one_time_recovery_attempted=True,previous_error="HTTP 403 before session creation");save(receiptpath,r)
        if r["state"]=="upload_initialized":
            transfer_local(r,work,video,receiptpath)
        if r["state"]=="transfer_sent":
            upload=call("vidiq_video_upload",{"uploadId":r["uploadId"]})
            if upload.get("status")!="ready":
                print(json.dumps(dict(state="processing",uploadId=r["uploadId"],provider_status=upload.get("status"))));return
            r.update(state="media_ready");save(receiptpath,r)
        if r["state"]=="media_ready":
            hour=8 if slot.endswith("am") else 16
            # Windows host is in Eastern time; use date-specific DST via local timezone.
            intended=datetime.fromisoformat(slot[:10]).replace(hour=hour).astimezone()
            if intended<=datetime.now().astimezone():raise ValueError("Planned slot elapsed; require new timing")
            publish_at=intended.isoformat()
            args={"text":brief["caption"],"media":[{"id":r["uploadId"],"type":"video"}],"destinations":[{"platform":"INSTAGRAM","platformAccountId":account,"isAiGenerated":True,"publishAt":publish_at}]}
            r.update(state="draft_attempted",submitted_args=args);save(receiptpath,r)
            draft=call("vidiq_social_post_draft_create",args)
            r.update(response=draft,postId=draft.get("postId"),revision=draft.get("revision"),state="draft_response");save(receiptpath,r)
            dest=draft.get("destinations",[])
            if len(dest)!=1 or dest[0].get("platform")!="INSTAGRAM" or dest[0].get("platformAccountId")!=account or dest[0].get("status")!="draft" or not draft.get("ready") or draft.get("credits")!=0 or dest[0].get("isAiGenerated") is not True or draft.get("media",{}).get("videos")!=1 or draft.get("text")!=brief["caption"]:raise RuntimeError("Draft settings not verified; inspect response")
            r.update(state="draft_saved",publicationId=dest[0]["publicationId"],quote=0,updated_at=now());save(receiptpath,r)
            job.update(state="awaiting_approval",provider_draft=str(receiptpath));save(jobpath,job)
            for private in ("transfer-private.json","upload-session-private.json"):
                (work/private).unlink(missing_ok=True)
            print(json.dumps(dict(state=r["state"],postId=r["postId"],revision=r["revision"],publicationId=r["publicationId"],scheduledFor=dest[0].get("scheduledFor"),quote=r["quote"],caption=draft["text"])))
    finally:
        atomic_bytes(CONFIG,initial)
        backup.unlink()
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("slot");p.add_argument("--stage",choices=("init","draft","recover403"),default="draft");a=p.parse_args()
    with (ROOT/"draft-bridge.lock").open("a+b") as lock:
        lock.seek(0)
        if not lock.read(1):lock.write(b"0");lock.flush()
        lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        start(a.slot,a.stage)
