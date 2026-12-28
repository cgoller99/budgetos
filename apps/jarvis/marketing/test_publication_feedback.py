import unittest,tempfile,json
from pathlib import Path
from publication_feedback import enrich
class TestFeedback(unittest.TestCase):
 def test_identity_and_idempotence(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);slot="2026-12-27-am";q=root/"queue"/slot;q.mkdir(parents=True)
   p=q.parent/(slot+".json");marker=q/"native-publication.json";receipt=q/"provider-draft-receipt.json"
   job=dict(slot=slot,state="awaiting_approval",sha256="hash")
   identity=dict(postId="post",revision="rev",publicationId="pub")
   m=dict(identity,state="completed",platformPostId="123456789",at="2026-12-27T13:00:00+00:00")
   r=dict(identity,state="draft_saved",sha256="hash",response={"destinations":[{"platform":"INSTAGRAM","publicationId":"pub"}]})
   def save(p,v):p.write_text(json.dumps(v))
   save(p,job);save(marker,m);save(receipt,r)
   self.assertEqual(enrich(root),0)
   job["state"]="published";save(p,job)
   save(marker,dict(m,revision="wrong"));self.assertEqual(enrich(root),0)
   save(marker,dict(m,platformPostId=None));self.assertEqual(enrich(root),0)
   save(marker,m);self.assertEqual(enrich(root),1)
   self.assertEqual(json.loads(p.read_text())["platform_post_id"],"123456789")
   self.assertEqual(enrich(root),0)
   save(marker,dict(m,platformPostId="987654321"));self.assertEqual(enrich(root),0)
if __name__=="__main__":unittest.main()
