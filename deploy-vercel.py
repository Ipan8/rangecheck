#!/usr/bin/env python3
"""Deploy RangeCheck Next.js app to Vercel (project: rangecheck, team ipan12).
Pattern copied from ~/workspace/solana-perps-hackathon/hourglass/verify-2026-12-05-round2/deploy-vercel.py
(proven 5 Dec for Hourglass + TapeOut). Uploads app source files
(no node_modules/.next/.git/package-lock.json) then creates a production
deployment. Fully client-side, no secrets in any file.
Env vars: none needed at deploy time — NEXT_PUBLIC_SOLANA_RPC_URL defaults
to https://api.devnet.solana.com in code; COINGECKO_API_KEY not claimed yet.
"""
import base64, hashlib, json, os, subprocess, sys

VERCEL = "/opt/hatch/bin/vercel"
TEAM = "team_Yeq06FGN6WAArgrCwcsiUqrB"
PROJECT = "rangecheck"
APP = "/home/hatch/workspace/long-tail-coingecko"
OUT = "/home/hatch/workspace/long-tail-coingecko/verify-2026-12-05/vercel-deploy-result.json"

SKIP_DIRS = {"node_modules", ".next", ".git"}
# .env.local holds the real CoinGecko key (mode 600, gitignored) — it must
# NEVER be uploaded anywhere. The key reaches Vercel as an env var instead.
SKIP_FILES = {"package-lock.json", ".env.local"}
# CLI argv limit (MAX_ARG_STRLEN 128KB): base64 of files > ~100KB cannot be
# passed via --arguments-json. The 4 PNGs are docs/evidence only — the app
# never serves them at runtime (README renders them from the GitHub repo).
MAX_UPLOAD_BYTES = 100_000

def call_tool(name, args):
    r = subprocess.run([VERCEL, "call-tool", "--name", name,
                        "--arguments-json", json.dumps(args)],
                       capture_output=True, text=True, timeout=300)
    try:
        env = json.loads(r.stdout)
    except Exception:
        print("TOOL PARSE FAIL:", r.stdout[:500], r.stderr[:300])
        sys.exit(1)
    if isinstance(env, dict) and "content" in env:
        try:
            inner = json.loads(env["content"][0]["text"])
            if isinstance(inner, dict) and "result" in inner:
                return {"ok": True, "result": inner["result"]}
            return {"ok": True, "result": inner}
        except Exception:
            pass
    return env

files = []
for dp, dn, fn in os.walk(APP):
    dn[:] = [d for d in dn if d not in SKIP_DIRS]
    for f in fn:
        if f in SKIP_FILES:
            continue
        fp = os.path.join(dp, f)
        if os.path.getsize(fp) > MAX_UPLOAD_BYTES:
            print(f"skip (too large for argv): {os.path.relpath(fp, APP)}")
            continue
        files.append((os.path.relpath(fp, APP), fp))
files.sort()
print(f"{len(files)} files to upload")

recs = []
for i, (rel, fp) in enumerate(files):
    data = open(fp, "rb").read()
    args = {"teamId": TEAM, "contentLength": len(data),
            "requestBody": base64.b64encode(data).decode(),
            "xVercelDigest": hashlib.sha1(data).hexdigest()}
    res = call_tool("upload_file", args)
    if res.get("ok") is not True:
        print("UPLOAD FAIL:", rel, json.dumps(res)[:800])
        sys.exit(1)
    recs.append({"file": rel, "sha": hashlib.sha1(data).hexdigest(),
                 "size": len(data)})
    print(f"uploaded {i+1}/{len(files)}: {rel} ({len(data)}B)")

args = {"teamId": TEAM, "skipAutoDetectionConfirmation": "1", "requestBody": {
    "name": PROJECT, "project": PROJECT, "target": "production",
    "projectSettings": {"framework": None},
    "files": recs}}
res = call_tool("create_deployment", args)
print("create_deployment ok:", res.get("ok"))
print(json.dumps(res.get("result") or res.get("data") or res, indent=1)[:4000])
json.dump(res, open(OUT, "w"), indent=1)
print("result saved to", OUT)
