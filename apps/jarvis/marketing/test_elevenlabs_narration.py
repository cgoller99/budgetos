import unittest, tempfile, os, base64
from pathlib import Path
from unittest.mock import patch
import elevenlabs_narration as n
CUES=["Save for a goal.","Make a plan.","Review your spending.","Find Buxme on the App Store."]
GOOD={"tier":"starter","status":"active","max_credit_limit_extension":0,"character_count":100,"character_limit":10000}
class Tests(unittest.TestCase):
    def test_fail_closed(self):
        for change in [{"tier":"free"},{"status":"inactive"},{"max_credit_limit_extension":None},{"max_credit_limit_extension":"unlimited"},{"max_credit_limit_extension":100},{"character_count":9900}]:
            with self.assertRaises(ValueError):n.verify_subscription(GOOD|change,200)
    def test_missing_key_no_network(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{"ELEVENLABS_API_KEY":""}):
            with self.assertRaisesRegex(ValueError,"credential"):n.generate(CUES,d,d,api=lambda *a: self.fail("Network access"))
    def test_private_env_file(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{"ELEVENLABS_API_KEY":""}):
            q=Path(d)/"queue";q.mkdir()
            (q.parent/".env").write_text("ELEVENLABS_API_KEY=fixture")
            self.assertEqual(n.key(q),"fixture")
    def test_generation_and_no_repeat(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{"ELEVENLABS_API_KEY":"fixture"}):
            q=Path(d);w=q/"slot";w.mkdir();calls=[]
            def fake(k,path,body=None):
                calls.append(path)
                if body is None:return GOOD
                t=body["text"];s=[i*15.1/len(t) for i in range(len(t))];e=[(i+1)*15.1/len(t) for i in range(len(t))]
                return {"audio_base64":base64.b64encode(b"\0"*670320).decode(),"alignment":{"characters":list(t),"character_start_times_seconds":s,"character_end_times_seconds":e}}
            audio,caps,total=n.generate(CUES,w,q,api=fake)
            self.assertTrue(audio.exists()); self.assertEqual(len(caps),4);self.assertGreaterEqual(total,15);self.assertEqual(len(calls),2)
            with self.assertRaisesRegex(ValueError,"already exists"):n.generate(CUES,w,q,api=fake)
            self.assertEqual(len(calls),2)
    def test_quota_block_no_generation(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{"ELEVENLABS_API_KEY":"fixture"}):
            q=Path(d);w=q/"slot";w.mkdir();calls=[]
            def fake(k,path,body=None):
                calls.append(path);return GOOD|{"max_credit_limit_extension":10}
            with self.assertRaisesRegex(ValueError,"overage"):n.generate(CUES,w,q,api=fake)
            self.assertEqual(calls,["user/subscription"])
    def test_uncertain_generation_held(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{"ELEVENLABS_API_KEY":"fixture"}):
            q=Path(d);w=q/"slot";w.mkdir()
            def fake(k,path,body=None):
                if body is None:return GOOD
                raise RuntimeError("timeout")
            with self.assertRaises(RuntimeError):n.generate(CUES,w,q,api=fake)
            self.assertTrue((w/"elevenlabs-attempt.json").exists())
            with self.assertRaisesRegex(ValueError,"already exists"):n.generate(CUES,w,q,api=fake)
if __name__=="__main__":unittest.main()
