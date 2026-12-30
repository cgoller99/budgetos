import tempfile,unittest
from pathlib import Path
import kokoro_narration as k
CUES=["What are you working toward with the money you're saving?","Check your goal and make space for it in your own budget.","Buxme helps you organize goals alongside your everyday expenses.","Keep the bigger picture in view. Find Buxme on the App Store."]
class Tests(unittest.TestCase):
    def test_audio_captions(self):
        audio,caps,total=k.assemble(CUES,lambda _: (b"\x01\x00"*(k.RATE*4),k.RATE))
        self.assertEqual(len(caps),4);self.assertEqual(caps[0]["start"],0)
        self.assertEqual(caps[1]["start"],4.3);self.assertEqual(caps[-1]["end"],16.9)
        self.assertTrue(15<=total<=25);self.assertEqual(len(audio)//2/k.RATE,16.9)
    def test_reject_bad_rate(self):
        with self.assertRaises(ValueError):k.assemble(CUES,lambda _: (b"\0\0"*(k.RATE*4),22050))
    def test_reject_short_voice(self):
        with self.assertRaises(ValueError):k.assemble(CUES,lambda _: (b"\0\0"*(k.RATE//2),k.RATE))
    def test_reject_bad_cues(self):
        with self.assertRaises(ValueError):k.assemble(["only one"],lambda _: self.fail("Called synthesize"))
    def test_missing_model(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(ValueError):k.available({"kokoro_dir":d})
if __name__=="__main__":unittest.main()
