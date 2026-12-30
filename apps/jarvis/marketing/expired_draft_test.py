import unittest,tempfile,pathlib,json,time,datetime
from expired_draft import exact_expired,release
class TestExpiry(unittest.TestCase):
 def test_exact_and_no_retry(self):
  now=time.time();t=datetime.datetime.fromtimestamp(now-7200,datetime.timezone.utc).isoformat()
  d=dict(platform='INSTAGRAM',publicationId='pub',platformAccountId='acct',scheduledFor=t,isAiGenerated=True,status='draft',allowDeferral=False)
  job=dict(sha256='hash',state='awaiting_approval',caption='caption',slot='2020-01-01-am')
  rec=dict(sha256='hash',state='draft_saved',quote=0,postId='post',revision='rev',publicationId='pub',response={'destinations':[d]})
  live=dict(postId='post',revision='rev',credits=0,text='caption',media={'images':0,'videos':1},destinations=[dict(d)])
  self.assertTrue(exact_expired(job,rec,live,now))
  for status in ('submitted','scheduled','completed','failed'):
   live['destinations'][0]['status']=status;self.assertFalse(exact_expired(job,rec,live,now))
  live['destinations'][0]['status']='draft';live['revision']='changed';self.assertFalse(exact_expired(job,rec,live,now));live['revision']='rev'
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);q=root/'queue'/job['slot'];q.mkdir(parents=True)
   def save(p,v):p.write_text(json.dumps(v))
   def read(p):return json.loads(p.read_text())
   jp=q.parent/(job['slot']+'.json');save(jp,job);save(q/'provider-draft-receipt.json',rec);save(q/'native-publication.json',{})
   calls=[]
   def provider(post):calls.append(post);return live
   self.assertEqual(release(root,read,save,provider,now),[]);self.assertEqual(calls,[])
   (q/'native-publication.json').unlink()
   self.assertEqual(release(root,read,save,provider,now),[job['slot']]);self.assertEqual(read(jp)['state'],'expired_unpublished')
   self.assertEqual(release(root,read,save,provider,now),[]);self.assertEqual(calls,['post'])
 def test_external_completion_retires_only_the_matched_slot(self):
  from expired_draft import superseded
  d=dict(platform='INSTAGRAM',publicationId='pub',postId='post',platformAccountId='acct',status='draft',scheduledFor='2020-01-01T13:00:00Z')
  job=dict(sha256='hash',state='awaiting_approval',slot='2020-01-01-am')
  rec=dict(state='draft_saved',account='acct',postId='post',publicationId='pub',revision='rev',quote=0,sha256='hash',response={'destinations':[d]})
  done=dict(d,status='completed',postUrl='https://www.instagram.com/reel/Example/')
  failed=dict(d,platform='TIKTOK',publicationId='other',status='failed')
  now=time.time()
  for k in ['publicationId','platformAccountId','platform','status','postId','postUrl']:
   self.assertIsNone(superseded(job,rec,dict(finished=True,destinations=[dict(done,**{k:'wrong'})]),now))
  self.assertIsNone(superseded(job,rec,dict(finished=True,destinations=[done,dict(failed,status='submitted')]),now))
  with tempfile.TemporaryDirectory() as temp:
   root=pathlib.Path(temp);work=root/'queue'/job['slot'];work.mkdir(parents=True)
   def save(p,v):p.write_text(json.dumps(v))
   def read(p):return json.loads(p.read_text())
   path=work.with_suffix('.json');save(path,job);save(work/'provider-draft-receipt.json',rec)
   def check():return release(root,read,save,lambda post:self.fail('No draft retry'),now,status=lambda post:dict(finished=True,destinations=[failed,done]))
   self.assertEqual(check(),[job['slot']]);self.assertEqual(check(),[])
   self.assertEqual(read(path)['state'],'superseded_external')
   self.assertFalse(read(work/'expiry-receipt.json')['localContentVerified'])
if __name__=='__main__':unittest.main()
