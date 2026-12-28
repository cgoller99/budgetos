"""Exact owner-authorized Instagram submission on the isolated Windows gateway."""
import json, sys, time, os, re, hashlib, msvcrt
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from draft_bridge import ROOT, CONFIG, BASE, read, save, atomic_bytes, sha, unwrap, now

def check(ok,message):
    if not ok: raise RuntimeError(message)
def timestamp(s): return datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
def digest(owner,d):
    fields=['slot','postId','revision','publicationId','account','caption','sha256','publishAt','credits','aiDisclosure','at']
    return hashlib.sha256(json.dumps(['marketing-review-v1',owner,*[d[k] for k in fields]],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def main(slot,mode,consent):
    check(re.fullmatch(r'\d{4}-\d{2}-\d{2}-(am|pm)',slot),'Invalid slot')
    check(mode in ('publish','status'),'Invalid mode')
    work=ROOT/'queue'/slot; job=read(ROOT/'queue'/(slot+'.json')); receipt=read(work/'provider-draft-receipt.json')
    review=consent['review']; d=review['draft']; owner=consent['owner']
    check(review['state']=='publication_authorized' and review['digest']==digest(owner,d),'Consent mismatch')
    check(timestamp(review['approvedAt'])<=timestamp(review['publicationAuthorizedAt'])<=time.time()+90,'Consent timestamp')
    check(d['slot']==slot and d['account']=='buxmeapp' and d['credits']==0 and d['aiDisclosure'] is True,'Scope mismatch')
    check(all(d[k]==receipt[k] for k in ('postId','revision','publicationId','sha256')) and d['caption']==job['caption'] and d['sha256']==job['sha256']==sha(work/'preview.mp4'),'Local receipt mismatch')
    check(receipt['state']=='draft_saved' and receipt['quote']==0 and read(work/'receipt.json')['commercial_rights_recorded'] is True,'Receipt not ready')
    saved=receipt['response']['destinations']; check(len(saved)==1 and saved[0]['platform']=='INSTAGRAM' and saved[0]['publicationId']==d['publicationId'] and saved[0]['isAiGenerated'] is True and timestamp(saved[0]['scheduledFor'])==timestamp(d['publishAt']),'Destination mismatch')
    account=saved[0]['platformAccountId']
    marker=work/'native-publication.json'; backup=ROOT/'publication-config-recovery.json'
    # A previous crashed submission may have left its temporary configuration. Restore
    # only the isolated, validated read-only original before any further tool call.
    if backup.exists():
        check(marker.exists() and read(marker)['digest']==review['digest'],'Unknown configuration recovery')
        original=backup.read_bytes();old=json.loads(original.decode('utf-8-sig'))
        check(old['gateway']['bind']=='loopback' and old['gateway']['port']==18829 and old['gateway']['auth']['mode']=='token' and set(old['mcp']['servers']['vidiq']['toolFilter']['include'])==BASE and all(not t.startswith('vidiq__') or t[7:] in BASE for t in old['tools']['allow']),'Unsafe recovery configuration')
        atomic_bytes(CONFIG,original);backup.unlink();time.sleep(8)
        check(mode=='status','Recovered configuration; reconcile only')
    initial=CONFIG.read_bytes(); cfg=json.loads(initial.decode('utf-8-sig'))
    gateway=cfg['gateway']; include=cfg['mcp']['servers']['vidiq']['toolFilter']['include']; allow=cfg['tools']['allow']
    check(gateway['bind']=='loopback' and gateway['port']==18829 and gateway['auth']['mode']=='token','Unsafe gateway')
    check(set(include)==BASE and all(('vidiq__'+t) in allow for t in BASE) and all(not t.startswith('vidiq__') or t[7:] in BASE for t in allow),'Unexpected gateway permissions')
    check(not backup.exists() and not (ROOT/'draft-config-recovery.json').exists(),'Configuration recovery required')
    def call(tool,args):
        check(tool in BASE|{'vidiq_social_post_publish'},'Tool not allowed')
        body=json.dumps(dict(tool='vidiq__'+tool,args=args,sessionKey='main')).encode()
        req=Request('http://127.0.0.1:18829/tools/invoke',data=body,headers={'Content-Type':'application/json','Authorization':'Bearer '+gateway['auth']['token']},method='POST')
        with urlopen(req,timeout=55) as response:return unwrap(json.load(response))
    def persist(state,**extra):
        result=dict(digest=review['digest'],postId=d['postId'],revision=d['revision'],publicationId=d['publicationId'],state=state,at=now(),**extra)
        save(marker,result);return result
    def reconcile():
        status=call('vidiq_social_post_status',dict(postId=d['postId'],publicationId=d['publicationId']))
        matches=[x for x in status['destinations'] if x.get('publicationId')==d['publicationId'] and x.get('platformAccountId')==account and x.get('platform')=='INSTAGRAM']
        check(len(matches)==1,'Status mismatch'); x=matches[0]
        check(x.get('postId')==d['postId'],'Status post mismatch')
        platform_id=x.get('platformPostId')
        if x['status']!='completed' or not isinstance(platform_id,str) or not platform_id.isascii() or not platform_id.isdigit() or not 5<=len(platform_id)<=30:platform_id=None
        result=persist('reconciliationRequired' if x['status']=='draft' else x['status'],postUrl=x.get('postUrl'),platformPostId=platform_id)
        return result
    if marker.exists():
        old=read(marker);check(old['digest']==review['digest'],'Prior attempt differs')
        return reconcile()
    check(mode=='publish' and timestamp(d['publishAt'])>time.time(),'Expired or no attempted publication')
    accounts=call('vidiq_social_account_list',{'platform':'INSTAGRAM'})['accounts']
    check(len([a for a in accounts if a.get('platformAccountId')==account and a.get('username')=='buxmeapp' and a.get('platform')=='INSTAGRAM' and a.get('connectionActive') is True and a.get('canPublish') is True])==1,'Account unavailable')
    live=call('vidiq_social_post_draft_get',{'postId':d['postId']}); destinations=live['destinations']
    check(live['postId']==d['postId'] and live['revision']==d['revision'] and live['ready'] is True and live['credits']==0 and live['text']==d['caption'] and live['media']=={'images':0,'videos':1} and len(destinations)==1,'Provider revision changed')
    x=destinations[0]
    check(x.get('publicationId')==d['publicationId'] and x.get('platformAccountId')==account and x.get('platform')=='INSTAGRAM' and x.get('status')=='draft' and x.get('isAiGenerated') is True and x.get('allowDeferral') is False and not x.get('issue') and not x.get('pacing') and x.get('text',d['caption'])==d['caption'] and timestamp(x['scheduledFor'])==timestamp(d['publishAt']),'Provider settings changed')
    check(timestamp(d['publishAt'])>time.time()+15,'Too close to intended time')
    # Durable attempt marker before irreversible action; excess tools are temporary and isolated.
    persist('attempted')
    atomic_bytes(backup,initial)
    try:
        cfg['mcp']['servers']['vidiq']['toolFilter']['include']=list(include)+['vidiq_social_post_publish']
        cfg['tools']['allow']=list(allow)+['vidiq__vidiq_social_post_publish']
        atomic_bytes(CONFIG,json.dumps(cfg,indent=2).encode());time.sleep(8)
        check(timestamp(d['publishAt'])>time.time(),'Expired before submission')
        check(not (Path('D:/Jarvis/Phase4-14/STOP')).exists() and not (Path('D:/Jarvis/Phase2-14/STOP')).exists(),'Emergency stop')
        call('vidiq_social_post_publish',dict(postId=d['postId'],revision=d['revision'],publicationIds=[d['publicationId']]))
        persist('provider-response')
    except Exception:
        persist('submission-unconfirmed')
    finally:
        atomic_bytes(CONFIG,initial);backup.unlink()
    return reconcile()
if __name__=='__main__':
    with (ROOT/'draft-bridge.lock').open('a+b') as lock:
        lock.seek(0)
        if not lock.read(1):lock.write(b'0');lock.flush()
        lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        consent=json.load(sys.stdin)
        print(json.dumps(main(sys.argv[1],sys.argv[2],consent)))
