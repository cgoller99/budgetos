import unittest,sys,types,hashlib,tempfile,json,time
from pathlib import Path
if sys.platform!='win32':sys.modules['msvcrt']=types.ModuleType('msvcrt')
import social_bridge as s
class Social(unittest.TestCase):
 def setUp(self):
    self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
    self.root=Path(self.tmp.name); data=b'video';sha=hashlib.sha256(data).hexdigest()
    self.w=self.root/'social'/sha;self.w.mkdir(parents=True)
    (self.w/'preview.mp4').write_bytes(data)
    self.ids=dict(postId='post',revision='rev',publicationId='pub')
    self.j=dict(id='a'*36,sha=sha,platform='INSTAGRAM',account=s.ACCOUNTS['INSTAGRAM'],rights=True,music=True,caption='Buxme',title='Title',expires=time.time()*1000+60000,state='authorized',**self.ids)
    s.save(self.w/(self.j['id']+'.json'),dict(state='draft',**self.ids))
    self.sent=0
 def call(self,tool,args):
    j=self.j;p=j['platform'];a=j['account']
    if tool=='vidiq_social_account_list':return dict(accounts=[dict(platform=p,platformAccountId=a,connectionActive=True,canPublish=True)])
    if tool=='vidiq_social_post_draft_get':return dict(postId='post',revision='rev',ready=True,credits=0,text='Buxme',media={'images':0,'videos':1},destinations=[dict(status='draft',publicationId='pub',**s.destination(j))])
    if tool=='vidiq_social_post_publish':
        self.assertEqual(args,dict(postId='post',revision='rev',publicationIds=['pub']));self.sent+=1
        raise TimeoutError()
    if tool=='vidiq_social_post_status':return dict(destinations=[dict(status='completed',platform=p,platformAccountId=a,platformPostId='123',**self.ids)])
    self.fail(tool)
 def test_lost_response(self):
    with self.assertRaises(TimeoutError):s.process(self.j,None,self.call,self.root)
    self.assertEqual(s.process(self.j,None,self.call,self.root)['state'],'completed')
    self.assertEqual(self.sent,1)
 def test_wrong_account(self):
    self.j.update(platform='YOUTUBE',account='UCbosQrTtOhDWksFpT8T5z9g')
    with self.assertRaises(ValueError):s.process(self.j,None,self.call,self.root)
 def test_tiktok(self):
    self.j.update(platform='TIKTOK',account=s.ACCOUNTS['TIKTOK'],music=False)
    with self.assertRaises(ValueError):s.destination(self.j)
    self.j['music']=True
    self.assertFalse(s.destination(self.j)['autoAddMusic'])
 def test_changed(self):
    for platform in s.ACCOUNTS:
        self.j.update(platform=platform,account=s.ACCOUNTS[platform])
        for change in [dict(credits=1),dict(text='different'),dict(revision='other')]:
            def call(tool,args):
                x=self.call(tool,args)
                if tool=='vidiq_social_post_draft_get':x.update(change)
                return x
            with self.assertRaises(ValueError):s.process(self.j,None,call,self.root)
    self.assertEqual(self.sent,0)
if __name__=='__main__':unittest.main()
