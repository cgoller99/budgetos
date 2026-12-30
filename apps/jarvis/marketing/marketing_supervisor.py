"""Windows scheduled JARVIS marketing runner. Drafts only; publication is never enabled."""
from pathlib import Path
from datetime import datetime, timezone
import json, os, subprocess, sys
from content_planner import slot_time
from publication_feedback import enrich

ROOT=Path(__file__).resolve().parent
LAST_STATE=None
def load(p):return json.loads(p.read_text(encoding="utf-8-sig"))
def status(state,**info):
    global LAST_STATE
    p=ROOT/"marketing-supervisor-health.json"; tmp=p.with_suffix(".tmp")
    tmp.write_text(json.dumps(dict(state=state,time=datetime.now(timezone.utc).isoformat(),actor="jarvis-windows-marketing",**info),indent=2),encoding="utf-8")
    os.replace(tmp,p)
    LAST_STATE=state

def run_step(command, timeout, failure_state, **info):
    try:
        subprocess.run(command,check=True,timeout=timeout)
    except (subprocess.SubprocessError,OSError) as exc:
        status(failure_state,error=type(exc).__name__,**info)
        raise

def main():
    # Reconcile expired, never-submitted drafts before planning another slot.
    run_step([sys.executable,str(ROOT/"expired_draft.py")],120,"expiry_reconciliation_failed")
    enrich(ROOT)
    # Run bounded content generation first. Never skip its error or duplicate protection.
    run_step([sys.executable,str(ROOT/"marketing_queue.py")],300,"queue_failed")
    jobs=[load(p) for p in sorted((ROOT/"queue").glob("????-??-??-??.json"))]
    # One outstanding approval or uncertain write blocks further external work.
    for j in jobs:
        sid=j["slot"]
        if j["state"] in ("awaiting_approval","draft_prepared","submission_uncertain"):
            status("approval_pending",slot=sid);return
        receipt=ROOT/"queue"/sid/"provider-draft-receipt.json"
        if receipt.exists():
            r=load(receipt)
            if r.get("state") not in ("draft_saved","published","cancelled","rejected"):
                status("reconciliation_required",slot=sid,provider_state=r.get("state"));return
    for j in jobs:
        sid=j["slot"]
        if j.get("state")!="review_required" or not j.get("private_draft"):continue
        if slot_time(sid)<=datetime.now():continue
        # Check exact locally saved receipt and private brief in the bridge; no public publishing.
        run_step([sys.executable,str(ROOT/"draft_bridge.py"),sid,"--stage","draft"],210,"draft_blocked",slot=sid)
        receipt=ROOT/"queue"/sid/"provider-draft-receipt.json"
        r=load(receipt) if receipt.exists() else {}
        status("approval_pending" if r.get("state")=="draft_saved" else "provider_pending",slot=sid,provider_state=r.get("state"))
        return
    queue_health=load(ROOT/"queue-health.json")
    if queue_health.get("state")=="narration_setup_required":
        status("narration_setup_required",reason=queue_health.get("reason"));return
    status("idle",reason="No eligible new preview")
def run():
    global LAST_STATE
    LAST_STATE=None
    try:
        main()
    except Exception as exc:
        if LAST_STATE not in ("expiry_reconciliation_failed","queue_failed","draft_blocked"):
            status("blocked",error=type(exc).__name__)
        raise

if __name__=="__main__":
    run()

