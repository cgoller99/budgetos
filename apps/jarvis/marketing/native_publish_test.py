import sys,types,tempfile,pathlib,json,hashlib,datetime,unittest
from unittest.mock import patch
from datetime import timezone,timedelta
sys.modules['msvcrt']=types.ModuleType('msvcrt')
mock=types.ModuleType('draft_bridge')
mock.ROOT=pathlib.Path('.');mock.CONFIG=mock.ROOT/'openclaw.json'
mock.BASE={'vidiq_social_account_list','vidiq_social_post_draft_get','vidiq_social_post_status'}
mock.read=lambda p:json.loads(p.read_text())
mock.save=lambda p,v:p.write_text(json.dumps(v))
mock.atomic_bytes=lambda p,b:p.write_bytes(b)
mock.sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
mock.unwrap=lambda r:r
mock.now=lambda:datetime.datetime.now(timezone.utc).isoformat()
sys.modules['draft_bridge']=mock
import native_publish as n
class TestNative(unittest.TestCase):
 def test_exact_submission_and_reconcile(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);slot='2026-12-24-pm';q=root/'queue'/slot;q.mkdir(parents=True)
   start=datetime.datetime.now(timezone.utc);ts=(start+timedelta(hours=1)).isoformat()
   video=q/'preview.mp4';video.write_bytes(b'video');sha=mock.sha(video)
   d=dict(slot=slot,postId='post',revision='rev',publicationId='pub',account='buxmeapp',credits=0,aiDisclosure=True,sha256=sha,caption='caption',publishAt=ts,at=round((start-timedelta(seconds=2)).timestamp()*1000))
   dest=dict(platform='INSTAGRAM',platformAccountId='account',publicationId='pub',isAiGenerated=True,scheduledFor=ts,allowDeferral=False,status='draft')
   receipt=dict(postId='post',revision='rev',publicationId='pub',sha256=sha,state='draft_saved',quote=0,response={'destinations':[dest]})
   mock.save(q/'provider-draft-receipt.json',receipt);mock.save(q/'receipt.json',{'commercial_rights_recorded':True});mock.save(root/'queue'/(slot+'.json'),dict(sha256=sha,caption='caption'))
   config=root/'openclaw.json';initial=dict(gateway=dict(bind='loopback',port=18829,auth=dict(mode='token',token='mock')),mcp=dict(servers=dict(vidiq=dict(toolFilter=dict(include=sorted(mock.BASE))))),tools=dict(allow=['vidiq__'+t for t in sorted(mock.BASE)]));mock.save(config,initial);original=config.read_bytes()
   review=dict(state='publication_authorized',draft=d,digest=n.digest('owner',d),approvedAt=start.isoformat(),publicationAuthorizedAt=start.isoformat());consent=dict(owner='owner',review=review)
   calls=[]; delivery={'status':'scheduled','postUrl':None,'platformPostId':None};live=dict(postId='post',revision='rev',ready=True,credits=0,text='caption',media=dict(images=0,videos=1),destinations=[dest])
   class Response:
    def __init__(self,data):self.data=data
    def __enter__(self):return self
    def __exit__(self,*a):pass
    def read(self):return json.dumps(self.data)
   def urlopen(req,timeout):
    body=json.loads(req.data);tool=body['tool'];calls.append(tool)
    if tool.endswith('account_list'):return Response(dict(accounts=[dict(platform='INSTAGRAM',platformAccountId='account',username='buxmeapp',connectionActive=True,canPublish=True)]))
    if tool.endswith('draft_get'):return Response(live)
    if tool.endswith('publish'):
     assert body['args']==dict(postId='post',revision='rev',publicationIds=['pub']);assert 'vidiq_social_post_publish' in mock.read(config)['mcp']['servers']['vidiq']['toolFilter']['include'];return Response(dict(status='started'))
    return Response(dict(destinations=[dict(platform='INSTAGRAM',platformAccountId='account',publicationId='pub',postId='post',**delivery)]))
   with patch.multiple(n,ROOT=root,CONFIG=config,urlopen=urlopen),patch.object(n.time,'sleep',lambda *a:None):
    live['revision']='changed'
    with self.assertRaises(RuntimeError):n.main(slot,'publish',consent)
    self.assertFalse((q/'native-publication.json').exists());self.assertEqual(config.read_bytes(),original)
    live['revision']='rev'
    self.assertEqual(n.main(slot,'publish',consent)['state'],'scheduled');self.assertEqual(config.read_bytes(),original)
    self.assertEqual(n.main(slot,'status',consent)['state'],'scheduled');self.assertEqual(calls.count('vidiq__vidiq_social_post_publish'),1)
    delivery.update(status='completed',postUrl='https://www.instagram.com/reel/test/',platformPostId='1234567890')
    result=n.main(slot,'status',consent);self.assertEqual(result['platformPostId'],'1234567890')
    self.assertEqual(calls.count('vidiq__vidiq_social_post_publish'),1)
    delivery['platformPostId']='bad-id';self.assertIsNone(n.main(slot,'status',consent)['platformPostId'])
if __name__=='__main__':unittest.main()
