#!/usr/bin/env python3
"""비밀번호를 처음 정하거나 잊었을 때 쓰는 한 번짜리 설정 링크를 만든다(7일 동안 유효).

  python3 setup-link.py

api.turso.tech 가 연결된 작업방에서만 돈다. 새 링크를 만들면 전에 만든 링크는 못 쓰게 된다.
"""
import hashlib, json, secrets, time, urllib.request as R

API, SITE = "https://api.turso.tech/v1/organizations", "https://claude-skill-nine.vercel.app"

def call(url, body=None, token=None):
    head = {"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})}
    return json.load(R.urlopen(R.Request(url, None if body is None else json.dumps(body).encode(), head), timeout=20))

orgs = call(API)
base = next(u for o in (orgs if isinstance(orgs, list) else orgs["organizations"]) for u in [f"{API}/{o['slug']}/databases"]
            if any(d["Name"] == "claude-skill" for d in call(u)["databases"]))
host = call(base + "/claude-skill")["database"]["Hostname"]
jwt = call(base + "/claude-skill/auth/tokens?expiration=5m&authorization=full-access", {})["jwt"]
token = secrets.token_urlsafe(24)
value = f"{hashlib.sha256(token.encode()).hexdigest()}:{int(time.time()) + 7 * 86400}"
sql = "INSERT INTO settings(k,v) VALUES('setup',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v"
out = call(f"https://{host}/v2/pipeline", {"requests": [{"type": "execute", "stmt": {"sql": sql, "args": [{"type": "text", "value": value}]}}, {"type": "close"}]}, jwt)
assert out["results"][0]["type"] == "ok", out["results"][0]
print(f"{SITE}/setup#{token}")
