"""One owner-reviewed Buxme destination per receipt. All files stay on D:."""
import sys,json,hashlib,time,base64,os,msvcrt
from pathlib import Path
from urllib.request import Request,urlopen
from draft_bridge import ROOT,CONFIG,BASE,read,save,atomic_bytes,unwrap,transfer_local,sha
ACCOUNTS={'INSTAGRAM':'28836214179386371','TIKTOK':'_000C3IbPVDaApBaE9tMjmZb9ugRy0iZNPZv','YOUTUBE':'UCX278vm-YiqDxv_ovdBINiw'}
def require(ok):
    if not ok:raise ValueError('Social destination verification failed')
def stop():
    require(not any(Path(p).exists() for p in ('D:/Jarvis/Phase4-14/STOP','D:/Jarvis/Phase2-14/STOP',ROOT/'STOP')))
def destination(j):
    p=j['platform']
    require(j['account']==ACCOUNTS[p] and j['rights'] is True)
    d=dict(platform=p,platformAccountId=j['account'],allowDeferral=False)
    if p=='YOUTUBE':d.update(title=j['title'],privacyStatus='public',containsSyntheticMedia=True)
    else:d.update(isAiGenerated=True)
    if p=='TIKTOK':
        require(j['music'] is True)
        d.update(allowComment=True,autoAddMusic=False,brandContent=False,brandOrganic=True,musicUsageConfirmed=True,privacyLevel='PUBLIC_TO_EVERYONE')
    return d
def exact(j,d):
    require(d.get('ready') is True and d.get('credits')==0 and d['text']==j['caption'] and d['media']=={'images':0,'videos':1})
    x,=d['destinations']
    require(x['platform']==j['platform'] and x['platformAccountId']==j['account'] and x['status']=='draft' and not any(x.get(k) for k in ('issue','pacing','scheduledFor','allowDeferral','credits')))
    require(x.get('text',j['caption'])==j['caption'])
    if j['platform']=='YOUTUBE':require(x.get('containsSyntheticMedia') is True and x.get('privacyStatus')=='public' and x.get('title',j['title'])==j['title'])
    else:require(x.get('isAiGenerated') is True)
    if j['platform']=='TIKTOK':
        for k,v in destination(j).items():
            if k in x:require(x[k]==v)
    return dict(postId=d['postId'],revision=d['revision'],publicationId=x['publicationId'])
def process(j,video,call,root):
    import re
    dest=destination(j)
    require(re.fullmatch('[a-f0-9]{64}',j['sha']) and re.fullmatch('[a-f0-9-]{36}',j['id']))
    work=root/'social'/j['sha'];work.mkdir(parents=True,exist_ok=True)
    marker=work/(j['id']+'.json')
    old=read(marker) if marker.exists() else {}
    fields=('postId','revision','publicationId')
    if j['state']=='preparing' and old:
        return old if old.get('state')=='draft' else dict(state='uncertain')
    if j['state']!='preparing':
        require(all(old.get(k)==j[k] for k in fields))
        ids={k:j[k] for k in fields}
        if old['state']!='draft' or j['state']!='authorized':
            r=call('vidiq_social_post_status',dict(postId=j['postId'],publicationId=j['publicationId']))
            x,=r['destinations']
            require(all(x.get(k)==j[k] for k in ('platform','postId','publicationId')) and x['platformAccountId']==j['account'])
            state=x['status']
            if state=='completed' and (x.get('deliveredAsDraft') or not (x.get('platformPostId') or x.get('postUrl'))):state='uncertain'
            if state not in ('scheduled','inProgress','completed','failed','submitted'):state='uncertain'
            return dict(state=state,**ids)
    accounts=call('vidiq_social_account_list',{'platform':j['platform']})['accounts']
    valid=[a for a in accounts if a['platform']==j['platform'] and a['platformAccountId']==j['account'] and a.get('canPublish') is True and a.get('connectionActive') is True]
    if len(valid)!=1:return dict(state='blocked')
    require(time.time()*1000<j['expires'])
    if j['state']=='preparing':
        file=work/'preview.mp4'
        data=base64.b64decode(video,validate=True)
        require(len(data)<=3000000 and hashlib.sha256(data).hexdigest()==j['sha'])
        if not file.exists():atomic_bytes(file,data)
        require(sha(file)==j['sha'])
        path=work/'upload.json'
        if not path.exists():
            save(path,dict(state='attempted'))
            u=call('vidiq_video_upload',dict(localFile=dict(path=str(file),sizeBytes=len(data),contentType='video/mp4'),title='Buxme'))
            r=dict(state='initialized',uploadId=u['uploadId'],sha256=j['sha'])
            save(work/'transfer-private.json',u);save(path,r)
            transfer_local(r,work,file,path)
        r=read(path)
        require(r['state'] in ('transfer_sent','ready') and r['sha256']==j['sha'])
        if r['state']!='ready':
            u=call('vidiq_video_upload',dict(uploadId=r['uploadId']))
            if u.get('status') in ('waiting','processing','uploading'):return dict(state='processing')
            require(u['status']=='ready')
            r['state']='ready';save(path,r)
        save(marker,dict(state='attempted'))
        d=call('vidiq_social_post_draft_create',dict(text=j['caption'],media=[dict(type='video',id=r['uploadId'])],destinations=[dest]))
        result=dict(state='draft',**exact(j,d))
        save(marker,result);return result
    live=call('vidiq_social_post_draft_get',dict(postId=j['postId']))
    require(exact(j,live)==ids and sha(work/'preview.mp4')==j['sha'])
    stop();require(time.time()*1000<j['expires'])
    save(marker,dict(state='attempted',**ids))
    call('vidiq_social_post_publish',dict(postId=j['postId'],revision=j['revision'],publicationIds=[j['publicationId']]))
    return dict(state='submitted',**ids)
def main(payload):
    stop()
    j=payload['job'];destination(j)
    initial=CONFIG.read_bytes();cfg=json.loads(initial.decode('utf-8-sig'))
    g=cfg['gateway'];include=cfg['mcp']['servers']['vidiq']['toolFilter']['include'];allow=cfg['tools']['allow']
    require(g['bind']=='loopback' and g['port']==18829 and g['auth']['mode']=='token' and set(include)==BASE and {x[7:] for x in allow if x.startswith('vidiq__')}==BASE)
    require(not any(ROOT.glob('*config-recovery.json')))
    extras={'vidiq_video_upload','vidiq_social_post_draft_create'} if j['state']=='preparing' else {'vidiq_social_post_publish'} if j['state']=='authorized' else set()
    def call(tool,args):
        stop();require(tool in BASE|extras)
        data=json.dumps(dict(tool='vidiq__'+tool,args=args,sessionKey='main')).encode()
        req=Request('http://127.0.0.1:18829/tools/invoke',data=data,headers={'Content-Type':'application/json','Authorization':'Bearer '+g['auth']['token']})
        with urlopen(req,timeout=55) as response:return unwrap(json.load(response))
    backup=ROOT/'social-config-recovery.json'
    try:
        if extras:
            atomic_bytes(backup,initial)
            include.extend(sorted(extras));allow.extend('vidiq__'+t for t in sorted(extras))
            atomic_bytes(CONFIG,json.dumps(cfg).encode());time.sleep(8)
        return process(j,payload.get('video'),call,ROOT)
    finally:
        if extras and backup.exists():
            atomic_bytes(CONFIG,initial);backup.unlink()
if __name__=='__main__':
    with (ROOT/'draft-bridge.lock').open('a+b') as lock:
        lock.seek(0)
        if not lock.read(1):lock.write(b'0');lock.flush()
        lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        print(json.dumps(main(json.load(sys.stdin))))
