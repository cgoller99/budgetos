"""Release expired *unpublished* slots; never change the provider draft or retry a write."""
import json, re, time
from pathlib import Path
from datetime import datetime, timezone
from urllib.request import Request, urlopen
from content_planner import past_slot

def exact_expired(job,receipt,live,now):
    if receipt.get('sha256')!=job.get('sha256') or not job.get('sha256') or job.get('state')!='awaiting_approval' or receipt.get('state')!='draft_saved' or receipt.get('quote')!=0:return False
    saved=receipt.get('response',{}).get('destinations',[]);actual=live.get('destinations',[])
    if len(saved)!=1 or len(actual)!=1:return False
    old,new=saved[0],actual[0]
    if any(live.get(k)!=receipt.get(k) for k in ('postId','revision')) or live.get('credits')!=0 or live.get('text')!=job.get('caption') or live.get('media')!={'images':0,'videos':1}:return False
    if any(new.get(k)!=old.get(k) for k in ('platform','platformAccountId','publicationId','scheduledFor','isAiGenerated')):return False
    if new.get('publicationId')!=receipt.get('publicationId') or new.get('platform')!='INSTAGRAM' or new.get('status')!='draft' or new.get('allowDeferral') is not False or new.get('isAiGenerated') is not True:return False
    try:return datetime.fromisoformat(new['scheduledFor'].replace('Z','+00:00')).timestamp()<=now
    except (TypeError,ValueError,KeyError):return False

def superseded(job,receipt,result,now):
    # A completed destination is evidence against resubmission, never proof
    # that our local movie was published. Preserve both identities separately.
    old=receipt.get('response',{}).get('destinations',[])
    rows=result.get('destinations',[])
    if len(old)!=1 or result.get('finished') is not True or not rows:return None
    if any(d.get('status') not in ('completed','cancelled','failed') or d.get('postId')!=receipt.get('postId') for d in rows):return None
    if not all(receipt.get(k) for k in ('postId','publicationId','account','revision','sha256')):return None
    if receipt.get('quote')!=0 or job.get('sha256')!=receipt['sha256'] or old[0].get('status')!='draft':return None
    try:
        t=datetime.fromisoformat(old[0]['scheduledFor'].replace('Z','+00:00'))
        if not t.tzinfo or t.timestamp()>now:return None
    except (ValueError,TypeError,KeyError,AttributeError):return None
    matches=[d for d in rows if d.get('publicationId')==receipt['publicationId']]
    if len(matches)!=1:return None
    d=matches[0]
    if d.get('status')!='completed' or not re.fullmatch(r'https://(?:www[.])?instagram[.]com/(?:reel|p)/[A-Za-z0-9_-]+/?',d.get('postUrl') or ''):return None
    if any(r.get('platform')!='INSTAGRAM' or r.get('publicationId')!=receipt['publicationId'] or r.get('platformAccountId')!=receipt['account'] for r in (d,old[0])):return None
    return dict(kind='destination_already_completed',postId=receipt['postId'],publicationId=receipt['publicationId'],priorRevision=receipt['revision'],postUrl=d['postUrl'],localContentVerified=False)

def release(root,read,save,provider,now=None,status=None):
    now=time.time() if now is None else now
    released=[]
    for p in sorted((root/'queue').glob('????-??-??-??.json')):
        job=read(p);slot=job.get('slot','')
        if slot!=p.stem or not re.fullmatch(r'\d{4}-\d{2}-\d{2}-(am|pm)',slot):raise ValueError('Invalid queue slot')
        if job.get('state') not in ('awaiting_approval','review_required'):continue
        if not past_slot(slot,datetime.fromtimestamp(now)):continue
        work=root/'queue'/slot;receiptpath=work/'provider-draft-receipt.json'
        if (work/'native-publication.json').exists() or (root/'publication-config-recovery.json').exists() or (root/'draft-config-recovery.json').exists():continue
        closed='expired_unpublished'
        if not receiptpath.exists():
            if job['state']!='review_required':continue
            evidence={'kind':'private_preview_only'}
        else:
            receipt=read(receiptpath)
            if receipt.get('state')!='draft_saved' or job['state']!='awaiting_approval':continue
            evidence=superseded(job,receipt,status(receipt['postId']),now) if status else None
            if evidence:
                closed='superseded_external'
            else:
                live=provider(receipt['postId'])
                if not exact_expired(job,receipt,live,now):continue
                evidence={'kind':'provider_confirmed_unpublished','postId':receipt['postId'],'revision':receipt['revision'],'publicationId':receipt['publicationId'],'scheduledFor':live['destinations'][0]['scheduledFor']}
        save(work/'expiry-receipt.json',dict(evidence,at=datetime.fromtimestamp(now,timezone.utc).isoformat(),externalWrites=0))
        job.update(state=closed,publish_ready=False,expiry_evidence=str(work/'expiry-receipt.json'));save(p,job);released.append(slot)
    return released

def main():
    import msvcrt
    from draft_bridge import ROOT,CONFIG,BASE,read,save,unwrap
    with (ROOT/'draft-bridge.lock').open('a+b') as lock:
        lock.seek(0)
        if not lock.read(1):lock.write(b'0');lock.flush()
        lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        def provider(post,tool='vidiq_social_post_draft_get'):
            cfg=read(CONFIG);g=cfg['gateway'];inc=cfg['mcp']['servers']['vidiq']['toolFilter']['include'];allow=cfg['tools']['allow']
            if g['bind']!='loopback' or g['port']!=18829 or g['auth']['mode']!='token' or set(inc)!=BASE or any(t.startswith('vidiq__') and t[7:] not in BASE for t in allow):raise RuntimeError('Unexpected read-only gateway scope')
            payload=json.dumps({'tool':'vidiq__'+tool,'args':{'postId':post},'sessionKey':'main'}).encode()
            req=Request('http://127.0.0.1:18829/tools/invoke',data=payload,headers={'Content-Type':'application/json','Authorization':'Bearer '+g['auth']['token']},method='POST')
            with urlopen(req,timeout=55) as resp:return unwrap(json.load(resp))
        print(json.dumps({'released':release(ROOT,read,save,provider,status=lambda post:provider(post,"vidiq_social_post_status"))}))
if __name__=='__main__':main()
