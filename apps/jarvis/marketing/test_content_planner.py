import unittest
from datetime import datetime
from content_planner import *
class PlannerTest(unittest.TestCase):
    def test_calendar(self):
        self.assertEqual(upcoming(datetime(2026,12,23,16,8)),["2026-12-24-am","2026-12-24-pm"])
        self.assertTrue(past_slot("2026-12-23-pm",datetime(2026,12,23,16,8)))
    def test_unique_topics(self):
        jobs=[]
        for i in range(len(TOPICS)):
            t=select(jobs,[],"2026-12-24-pm")
            self.assertTrue(t)
            self.assertTrue(all(len(x)<=80 for x in t["cues"]))
            self.assertEqual(len(t["cues"]),4)
            self.assertNotIn(t["content_fingerprint"],[j["content_fingerprint"] for j in jobs])
            jobs.append(dict(t,slot=f"2026-12-{i+1:02}-am"))
        self.assertIsNone(select(jobs,[],"2026-12-24-pm"))
    def test_feedback_gates(self):
        jobs=[dict(state="published",platform="INSTAGRAM",platform_post_id=str(x),category="goals") for x in range(3)]
        samples=[dict(platform="INSTAGRAM",platform_post_id=str(x),age_hours=50,views=200,interactions=20) for x in range(3)]
        self.assertEqual(feedback_scores(jobs,samples[:2]),{})
        self.assertEqual(feedback_scores(jobs,samples),{"goals":.1})
        self.assertEqual(feedback_scores(jobs,[dict(s,views=None) for s in samples]),{})
        self.assertEqual(feedback_scores(jobs,[dict(s,age_hours=2) for s in samples]),{})
        self.assertEqual(feedback_scores(jobs,[dict(s,platform="TIKTOK") for s in samples]),{})
        self.assertEqual(select(jobs,samples,"2026-12-24-pm")["category"],"bills")
        self.assertEqual(select(jobs+[dict(category="bills",slot="2026-12-23-pm")],samples,"2026-12-24-pm")["category"],"goals")
    def test_draft_never_authorized(self):
        t=select([],[],"2026-12-24-pm")
        d=draft_brief(dict(t,slot="2026-12-24-pm",preview="test.mp4",sha256="test"))
        self.assertFalse(d["publish_ready"])
        self.assertTrue(d["not_uploaded"])
        self.assertIsNone(d["quoted_cost"])
if __name__=="__main__": unittest.main(verbosity=2)
