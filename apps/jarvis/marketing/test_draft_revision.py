from copy import deepcopy
from datetime import datetime, timezone
import unittest
from draft_revision import validate_draft


class Review(unittest.TestCase):
    def setUp(self):
        self.job = {"caption": "Buxme"}
        self.now = datetime(2026, 12, 29, tzinfo=timezone.utc)
        self.data = {"postId": "a", "revision": "new123", "text": "Buxme", "ready": True,
                     "credits": 0, "media": {"images": 0, "videos": 1},
                     "destinations": [{"platform": "INSTAGRAM", "platformAccountId": "b",
                      "publicationId": "c", "status": "draft", "isAiGenerated": True,
                      "allowDeferral": False, "media": {"images": 0, "videos": 1},
                      "scheduledFor": "2026-12-30T13:00:00Z"}]}
        self.old = {"postId": "a", "revision": "old123", "account": "b",
                    "publicationId": "c", "response": deepcopy(self.data)}
        self.old["response"]["revision"] = "old123"

    def validate(self, data):
        validate_draft(data, self.job, self.old, updated=True, now=self.now)

    def test_matching_private_video(self):
        self.validate(self.data)
        validate_draft(self.old["response"], self.job, self.old, now=self.now)

    def test_refuse_wrong_version_price_caption_or_platform(self):
        for key, v in [("text", "changed"), ("credits", 1), ("postId", "changed"),
                       ("revision", "old123"), ("destinations", []), ("ready", False)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.validate(dict(self.data, **{key: v}))
        for key, v in [("status", "scheduled"), ("isAiGenerated", False), ("text", "other"),
                       ("media", {"images":1,"videos":0}), ("allowDeferral", True),
                       ("platformAccountId","x"), ("pacing", {"reason":"too_close"}),
                       ("scheduledFor","2026-12-30T16:00:00Z"), ("publicationId","x")]:
            d = deepcopy(self.data)
            d["destinations"][0][key] = v
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.validate(d)

    def test_expired_slot(self):
        self.now = datetime(2027, 1, 1, tzinfo=timezone.utc)
        with self.assertRaises(ValueError):
            self.validate(self.data)
