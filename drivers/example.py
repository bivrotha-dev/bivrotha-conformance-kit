#!/usr/bin/env python3
"""A conformance driver: a toy Bivrotha server client plus the protocol loop (stdlib only).
    bivrotha-conformance run --section server --driver 'python3 drivers/example.py'"""
import json, os, re, sys, time, urllib.error, urllib.request, uuid

EP, PROP, KEY = (os.environ[k] for k in ("BIVROTHA_ENDPOINT", "BIVROTHA_PROPERTY", "BIVROTHA_SECRET"))
granted, errors = set(), []  # consent is fail-closed: nothing is sent until the case grants a purpose

def uuid7():  # 48 bits of milliseconds, version 7, variant 10, random rest
    r = uuid.uuid4().int
    return str(uuid.UUID(int=(int(time.time() * 1000) << 80) | (7 << 76) | ((r >> 64 & 0xFFF) << 64) | (2 << 62) | (r & (2**62 - 1))))

def event(name, props=None, subject=None, purpose="analytics"):
    return {"eventId": uuid7(), "eventName": name, "schemaVersion": 1, "subject": subject or {},
            "attributes": props or {}, "purposes": ["PURPOSE_" + purpose.upper()],
            "provenance": {"sdk": "bivrotha-example", "sdkVersion": "0.1.0"}}

def post(path, body):  # 429 and 5xx are retried with the same Idempotency-Key; other errors are reported
    key, status = str(uuid.uuid4()), 0
    for _ in range(3):
        headers = {"content-type": "application/json", "x-bivrotha-property": PROP, "x-bivrotha-secret": KEY, "idempotency-key": key}
        try:
            return urllib.request.urlopen(urllib.request.Request(EP + path, json.dumps(body).encode(), headers))
        except urllib.error.HTTPError as e:
            status = e.code
            if status < 500 and status != 429:
                break
    errors.append({"status": status})

def step(s):
    if s["do"] == "consent":
        granted.update(s["state"])
    elif s["do"] == "track":
        if s["purpose"] in granted:
            post("/v1/events", event(s["name"], s["props"], s["subject"], s["purpose"]))
    elif s["do"] == "batch":
        events = [event(e["event"], purpose=e["purpose"]) for e in s["events"] if e["purpose"] in granted]
        if events:
            post("/v1/batch", {"events": events})
    elif s["do"] == "identify":
        c = s["contact"]
        ids = [{"kind": "email", "value": c["email"].strip().lower()}] if "email" in c else []
        ids += [{"kind": "phone", "value": "+" + re.sub(r"\D", "", c["phone"])}] if "phone" in c else []
        post("/v1/identify", {**event("identify"), "subject": {"accountId": s["accountId"], "identifiers": ids}})
    elif s["do"] not in ("flush", "storage"):
        return {"ok": False, "error": {"kind": "unsupported"}}
    return {"ok": True, "storageEmpty": True, "queueEmpty": True, "errors": []}

for line in sys.stdin:
    seen = len(errors)
    reply = step(json.loads(line))
    if len(errors) > seen:
        reply = {"ok": False, "error": errors[-1]}
    print(json.dumps(reply), flush=True)
