"""Reconcile a private narration replacement. No publication or gateway permissions.

The operator passes a ready media ID and the draft-edit response. All files,
including the prior receipt, are retained. A changed revision needs fresh review.
"""
import hashlib
import json
import os
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path


def read(file):
    return json.loads(file.read_text(encoding="utf-8-sig"))


def write(file, data):
    tmp = file.with_suffix(file.suffix + ".stage")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(tmp, file)


def check(ok, message):
    if not ok:
        raise ValueError(message)


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def validate_draft(data, job, prior, *, updated=False, now=None):
    """No scheduled/published destinations, changed settings or ambiguous receipts."""
    check(data.get("postId") == prior["postId"] and data.get("text") == job["caption"],
          "Post or caption changed")
    check(data.get("credits") == 0 and data.get("ready") is True and
          data.get("media") == {"videos": 1, "images": 0}, "Unexpected quote or media")
    rev = data.get("revision")
    check(isinstance(rev, str) and re.fullmatch(r"[A-Za-z0-9-]{5,64}", rev)
          and (rev != prior["revision"]) == updated, "Unexpected draft revision")
    original = prior["response"]["destinations"]
    dests = data["destinations"]
    check(len(original) == len(dests) == 1, "Unexpected destination count")
    d, old = dests[0], original[0]
    check(d["platformAccountId"] == old["platformAccountId"] == prior["account"]
          and d["platform"] == old["platform"] == "INSTAGRAM" and d["status"] == old["status"] == "draft"
          and d["publicationId"] == old["publicationId"] == prior["publicationId"]
          and d["isAiGenerated"] is True and d.get("allowDeferral") is False
          and d.get("media", data["media"]) == data["media"]
          and not any(d.get(k) for k in ("issue", "pacing", "trialParams"))
          and (d.get("text") is None or d["text"] == job["caption"]), "Unexpected draft settings")
    when = datetime.fromisoformat(d["scheduledFor"].replace("Z", "+00:00"))
    check(d["scheduledFor"] == old["scheduledFor"] and when > (now or datetime.now(timezone.utc)),
          "Slot changed or expired")


def inspect(root, slot, candidate, expected_sha, old_revision):
    check(re.fullmatch(r"\d{4}-\d\d-\d\d-(am|pm)", slot), "Invalid slot")
    work = root / "queue" / slot
    job = read(work.with_suffix(".json"))
    old = read(work / "provider-draft-receipt.json")
    check(job["slot"] == slot and job["state"] == "awaiting_approval"
          and old["state"] == "draft_saved" and old["quote"] == 0
          and not job.get("publish_ready") and old["revision"] == old_revision
          and job["sha256"] == old["sha256"] == digest(work / "preview.mp4"), "Old draft changed")
    check(not any((work / name).exists() for name in
                  ("native-publication.json", "owner-review.json", "publication-consent.json"))
          and not any((root / name).exists() for name in
                      ("publication-config-recovery.json", "draft-config-recovery.json")),
          "Approval or recovery already present")
    check(read(root / "dashboard-sync.json")["state"] == "awaiting_review", "Review is no longer pending")
    validate_draft(old["response"], job, old)
    receipt, voice = read(candidate / "receipt.json"), read(candidate / "kokoro-receipt.json")
    video = candidate / "preview.mp4"
    check(receipt["sha256"] == digest(video) == expected_sha != job["sha256"]
          and 0 < video.stat().st_size <= 3_000_000 and 15 <= receipt["seconds"] <= 25
          and receipt["paid_api_calls"] == voice["paid_api_calls"] == 0
          and receipt["commercial_rights_recorded"] is True and receipt["publish_ready"] is False,
          "Replacement video not verified")
    check(voice["voice"] == "bm_george" and voice["provider"] == "Kokoro local"
          and read(candidate / "kokoro-cues.json") == job["cues"]
          and digest(candidate / "narration.wav") == read(candidate / "manifest.json")["narration"]["sha256"],
          "Voice or script mismatch")
    return job, old, receipt


def reconcile(root, slot, candidate, expected_sha, old_revision, upload_id, response):
    """Run under draft-bridge.lock. Stage first. A crash can only hold the slot."""
    job, old, receipt = inspect(root, slot, candidate, expected_sha, old_revision)
    validate_draft(response, job, old, updated=True)
    check(upload_id and upload_id != old["uploadId"], "Missing replacement media")
    work = root / "queue" / slot
    job_path = work.with_suffix(".json")
    archive = work / ("original-" + old_revision)
    archive.mkdir(exist_ok=False)
    files = ["manifest.json", "receipt.json", "preview.mp4", "narration.wav",
             "provider-draft-receipt.json", "private-draft.json"]
    for name in files:
        if (work / name).is_file():
            shutil.copyfile(work / name, archive / name)
    shutil.copyfile(job_path, archive / "job.json")
    write(archive / "replacement-receipt.json", response)
    check(digest(archive / "preview.mp4") == old["sha256"], "Backup verification failed")
    write(job_path, dict(job, state="interrupted_review", publish_ready=False))
    for name in ("narration.wav", "kokoro-receipt.json", "kokoro-cues.json", "preview.mp4"):
        temp = work / (name + ".stage")
        shutil.copyfile(candidate / name, temp)
        os.replace(temp, work / name)
    check(digest(work / "preview.mp4") == expected_sha, "Copy verification failed")
    manifest = read(candidate / "manifest.json")
    manifest["narration"]["file"] = str(work / "narration.wav")
    write(work / "manifest.json", manifest)
    path = str(work / "preview.mp4")
    write(work / "receipt.json", dict(receipt, video=path))
    brief = read(work / "private-draft.json")
    write(work / "private-draft.json", dict(brief, sha256=expected_sha, video=path,
                                            not_uploaded=False, publish_ready=False))
    now = datetime.now(timezone.utc).isoformat()
    args = dict(old["submitted_args"], media=[{"type": "video", "id": upload_id}])
    write(work / "provider-draft-receipt.json", dict(old, response=response,
          uploadId=upload_id, submitted_args=args, revision=response["revision"],
          previousRevision=old_revision, sha256=expected_sha, updated_at=now))
    write(job_path, dict(job, sha256=expected_sha, preview=path, seconds=receipt["seconds"],
                         completed_at=now, publish_ready=False, narration_source="Kokoro local"))
    return {"slot": slot, "revision": response["revision"], "state": "awaiting_approval",
            "seconds": receipt["seconds"], "sha256": expected_sha}
