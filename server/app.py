#!/usr/bin/env python3
"""Tim's Hub on its own server.

Serves the hub under /hub/ and keeps its data in SQLite. It has no login of its own: for every visitor it asks
BrickRadar, which runs next to it, who the login cookie belongs to. The owner gets the whole hub, everyone else
gets crew.html and the timetable. That is checked here for every request, not just hidden in the page.
"""
import base64
import hashlib
import html
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, Response, abort, g, jsonify, redirect, request, send_from_directory

import bank
import claude
import push
import repost

SITE = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("HUB_DATA", SITE / ".hub-data"))
AUTH_URL = os.environ.get("HUB_AUTH_URL", "http://127.0.0.1:8765/auth/check")
SCANNER = os.environ.get("HUB_SCANNER", "/scan")
OWNER_NAME = os.environ.get("HUB_OWNER_NAME", "Tim")
BUFFER_URL = os.environ.get("HUB_BUFFER_URL", "https://api.buffer.com")
PORT = int(os.environ.get("HUB_PORT", "8770"))
KEEP_BACKUPS = 30
PLATFORMS = {"youtube", "tiktok", "instagram"}
# The same list as TIMES in shorts.js, Monday to Sunday.
TIMES = [["17:00", "20:00"], ["18:00", "21:00"], ["18:00", "21:00"], ["18:00", "21:00"],
         ["16:00", "19:00"], ["11:00", "19:00"], ["17:00", "20:00"]]

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024


# ---------------------------------------------------------------- database

SCHEMA = """
create table if not exists meta (k text primary key, v text not null);
-- The owner's private hub: one row per item. A deleted item stays as a row with data null, so other devices hear of it.
create table if not exists docs (coll text not null, id text not null, data text, rev integer not null, primary key (coll, id));
create index if not exists docs_rev on docs (rev);
create table if not exists people (id text primary key, name text not null, owner integer not null);
-- Everyone posts to the same channels, so one exact time can only be booked once.
create table if not exists slots (id text primary key, owner text not null, starts_at integer not null unique,
  title text not null, platforms text not null, done integer not null default 0);
create table if not exists buffer_posts (id text primary key, service text not null, due_at integer not null,
  status text not null, body text not null);
-- The owner's bank transactions, read through Enable Banking. Only what counts for the debt is copied to docs.
create table if not exists bank_tx (id text primary key, day text not null, cents integer not null, currency text not null,
  name text not null, note text not null);
-- The owner's Vinted listings, as the Chrome extension last saw them on their profile. Times are in seconds.
create table if not exists vinted (id text primary key, title text not null, cents integer not null, uploaded integer not null,
  live integer not null, likes integer not null, views integer not null, seen integer not null, reposts integer not null, done_at integer);
-- The owner's devices that get notifications.
create table if not exists push_devices (endpoint text primary key, site text not null);
-- What Claude may use to reach the schedule: one-time codes, short access keys and longer refresh keys, as hashes only.
create table if not exists claude_keys (hash text primary key, kind text not null, uid text not null, until integer not null,
  challenge text not null default '', back text not null default '');
"""


def connect():
    db = sqlite3.connect(DATA / "hub.db", timeout=15, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("pragma busy_timeout=15000")
    return db


def db():
    if "db" not in g:
        g.db = connect()
    return g.db


@app.teardown_appcontext
def close_db(_):
    if "db" in g:
        g.pop("db").close()


class Write:
    """with Write(): everything inside is saved together or not at all."""
    def __enter__(self):
        db().execute("begin immediate")
        return db()

    def __exit__(self, kind, *_):
        db().execute("rollback" if kind else "commit")


def meta(k, default=None):
    row = db().execute("select v from meta where k=?", (k,)).fetchone()
    return json.loads(row["v"]) if row else default


def set_meta(k, v):
    db().execute("insert into meta values (?,?) on conflict (k) do update set v=excluded.v", (k, json.dumps(v)))


def init():
    DATA.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as d:
        d.execute("pragma journal_mode=wal")
        d.executescript(SCHEMA)
        # Tells devices that this is still the same database. If the server is ever set up from nothing, the value
        # changes and each device sends its own copy again instead of mistaking the empty database for deletions.
        d.execute("insert or ignore into meta values ('epoch', ?)", (json.dumps(secrets.token_hex(8)),))


# ---------------------------------------------------------------- who is asking

_seen = {}                      # cookie hash -> (time, user). Saves asking BrickRadar for every file of one page.
_seen_lock = threading.Lock()


def ask_login():
    """The visitor as BrickRadar knows them, or None."""
    cookie = request.headers.get("Cookie", "")
    if not cookie:
        return None
    key, now = hashlib.sha256(cookie.encode()).hexdigest(), time.time()
    with _seen_lock:
        t, user = _seen.get(key, (0, None))
    if now - t < 10:
        return user
    try:
        req = urllib.request.Request(AUTH_URL, headers={
            "Cookie": cookie, "X-Forwarded-Proto": request.headers.get("X-Forwarded-Proto", "http")})
        with urllib.request.urlopen(req, timeout=5) as r:
            user = json.load(r)
            user = {"id": str(user["id"]), "owner": user["owner"] is True,
                    "name": OWNER_NAME if user["owner"] is True else str(user["name"])[:40]}
            g.renew = r.headers.get_all("Set-Cookie") or []
    except urllib.error.HTTPError as x:
        if x.code not in (401, 403):
            abort(503)
        user = None
    except (OSError, ValueError, KeyError, TypeError):
        abort(503)
    with _seen_lock:
        if len(_seen) > 500:
            _seen.clear()
        _seen[key] = (now, user)
    if user:
        row = db().execute("select name, owner from people where id=?", (user["id"],)).fetchone()
        if not row or (row["name"], bool(row["owner"])) != (user["name"], user["owner"]):
            db().execute("insert into people values (?,?,?) on conflict (id) do update set name=excluded.name, owner=excluded.owner",
                         (user["id"], user["name"], int(user["owner"])))
    return user


def signed_in(f):
    @wraps(f)
    def wrap(*a, **k):
        g.user = ask_login()
        if not g.user:
            return jsonify(error="Log in first."), 401
        return f(*a, **k)
    return wrap


def owner_only(f):
    @wraps(f)
    @signed_in
    def wrap(*a, **k):
        if not g.user["owner"]:
            return jsonify(error="Only the owner can do this."), 403
        return f(*a, **k)
    return wrap


@app.before_request
def same_site_only():
    """Another website must not be able to change anything with a logged-in visitor's cookie."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    # Claude's servers call these. They never look at the login cookie, only at keys that Claude sends itself.
    if request.path in ("/hub/mcp", "/hub/oauth/token", "/hub/oauth/register"):
        return
    site, origin = request.headers.get("Sec-Fetch-Site"), request.headers.get("Origin")
    # Browsers don't let a website claim this origin, so the listing dates can only come from an installed extension.
    if request.path == "/hub/api/vinted" and (origin or "").startswith("chrome-extension://") and request.is_json:
        return
    if (site and site != "same-origin") or (origin and origin.split("://")[-1] != request.host) \
            or not (request.is_json or (request.path == "/hub/oauth/authorize" and (site or origin))):
        abort(403)


@app.after_request
def headers(resp):
    h = resp.headers
    h.setdefault("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'")
    h["X-Frame-Options"] = "DENY"
    h["X-Content-Type-Options"] = "nosniff"
    h["Referrer-Policy"] = "same-origin"
    h["X-Robots-Tag"] = "noindex, nofollow"
    h.setdefault("Cache-Control", "no-cache")
    if request.headers.get("X-Forwarded-Proto") == "https":
        h["Strict-Transport-Security"] = "max-age=31536000"
    for c in g.get("renew", []):
        h.add("Set-Cookie", c)
    return resp


@app.errorhandler(400)
@app.errorhandler(403)
@app.errorhandler(404)
@app.errorhandler(413)
@app.errorhandler(503)
def plain_error(x):
    text = {503: "The login service isn't answering. Try again in a minute.", 413: "That's too much at once."}.get(x.code, x.name)
    if request.path.startswith("/hub/api/"):
        return jsonify(error=x.description if x.code == 400 else text), x.code
    return text, x.code, {"Content-Type": "text/plain; charset=utf-8"}


# ---------------------------------------------------------------- pages

@app.get("/hub/")
@app.get("/hub/index.html")
@app.get("/hub/crew.html")
def home():
    user = ask_login()
    if not user:
        return redirect("/login")
    crew = not user["owner"] or request.path.endswith("crew.html")
    return send_from_directory(SITE, "crew.html" if crew else "index.html", max_age=0)


@app.get("/hub/server.js")
def server_js():
    """Replaces the empty server.js from the repo. Tells the page that it runs here and who is looking."""
    user = ask_login()
    info = {"me": user, "scanner": SCANNER}
    text = json.dumps(info).replace("<", "\\u003c")
    return Response("window.HUB_SERVER=" + text + ";", mimetype="text/javascript", headers={"Cache-Control": "private, no-cache"})


@app.get("/hub/<path:name>")
def files(name):
    """Page files. They are public in the repo anyway, so they need no login."""
    if not re.fullmatch(r"[a-z0-9-]+\.(js|css|png|json)|tools/[A-Za-z0-9._/-]+", name) or "/." in name or ".." in name:
        abort(404)
    return send_from_directory(SITE, name, max_age=0)


# ---------------------------------------------------------------- the owner's private data

NAME = re.compile(r"[A-Za-z0-9_.:-]{1,120}")


def body(kind):
    j = request.get_json(silent=True)
    if not isinstance(j, kind):
        abort(400, "That request can't be read.")
    return j


@app.get("/hub/api/data")
@owner_only
def get_data():
    since = request.args.get("since", 0, type=int)
    epoch = meta("epoch")
    if request.args.get("epoch") != epoch:
        since = 0
    rows = db().execute("select coll, id, data, rev from docs where rev>? order by rev", (since,)).fetchall()
    return jsonify(epoch=epoch, rev=max([since] + [r["rev"] for r in rows]),
                   docs=[[r["coll"], r["id"], None if r["data"] is None else json.loads(r["data"])] for r in rows])


@app.post("/hub/api/data")
@owner_only
def put_data():
    j = body(dict)
    if j.get("epoch") != meta("epoch"):
        return jsonify(error="The server was set up again. Reload."), 409
    changes = j.get("changes")
    if not isinstance(changes, list):
        abort(400, "That request can't be read.")
    for c in changes:
        if not (isinstance(c, list) and len(c) == 3 and all(isinstance(x, str) and NAME.fullmatch(x) for x in c[:2])
                and (c[2] is None or isinstance(c[2], dict))):
            abort(400, "One of the items can't be saved.")
    with Write() as d:
        rev = d.execute("select coalesce(max(rev),0) from docs").fetchone()[0]
        for coll, id_, data in changes:
            rev += 1
            d.execute("insert into docs values (?,?,?,?) on conflict (coll,id) do update set data=excluded.data, rev=excluded.rev",
                      (coll, id_, None if data is None else json.dumps(data, ensure_ascii=False), rev))
    return jsonify(ok=True)


# ---------------------------------------------------------------- the shared timetable

def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def to_ms(text):
    try:
        t = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
        if t.tzinfo is None or not 2020 <= t.year <= 2100:
            raise ValueError
        return int(t.timestamp()) * 1000
    except (ValueError, OverflowError):
        abort(400, "That isn't a time.")


def slot_row(s):
    return {"id": s["id"], "owner": s["owner"], "starts_at": iso(s["starts_at"]), "title": s["title"],
            "platforms": json.loads(s["platforms"]), "done": bool(s["done"])}


def clean_slot(s):
    if not isinstance(s, dict):
        abort(400, "That request can't be read.")
    title, plats = s.get("title", ""), s.get("platforms", [])
    if not isinstance(title, str) or not isinstance(plats, list) or not all(isinstance(p, str) for p in plats) or set(plats) - PLATFORMS:
        abort(400, "That post can't be saved.")
    return to_ms(s.get("starts_at")), title.strip()[:200], json.dumps(sorted(set(plats)))


@app.get("/hub/api/timetable")
@signed_in
def timetable():
    since = (time.time() - 60 * 86400) * 1000
    return jsonify(
        me=g.user["id"],
        members=[{"user_id": p["id"], "name": p["name"], "role": "owner" if p["owner"] else "friend"}
                 for p in db().execute("select * from people order by owner desc, name")],
        slots=[slot_row(s) for s in db().execute("select * from slots where starts_at>=? order by starts_at", (since,))],
        buffer=[{"id": b["id"], "service": b["service"], "due_at": iso(b["due_at"]), "status": b["status"], "body": b["body"]}
                for b in db().execute("select * from buffer_posts where due_at>=? order by due_at", (since,))],
        times=meta("times", TIMES), gap=meta("gap", 2),
        bufferOn=bool(meta("buffer_key")) if g.user["owner"] else None)


@app.post("/hub/api/slots")
@signed_in
def add_slots():
    rows = [clean_slot(s) for s in body(list)]
    if not 1 <= len(rows) <= 60:
        abort(400, "Add between 1 and 60 posts at once.")
    try:
        with Write() as d:
            for t, title, plats in rows:
                d.execute("insert into slots values (?,?,?,?,?,0)", (secrets.token_hex(8), g.user["id"], t, title, plats))
    except sqlite3.IntegrityError:
        return jsonify(error="That time is taken."), 409
    return jsonify(ok=True)


@app.route("/hub/api/slots/<sid>", methods=["PATCH", "DELETE"])
@signed_in
def change_slot(sid):
    """Only your own posts, for the owner too."""
    mine = (sid, g.user["id"])
    if request.method == "DELETE":
        n = db().execute("delete from slots where id=? and owner=?", mine).rowcount
    else:
        done = body(dict).get("done")
        if not isinstance(done, bool):
            abort(400, "That request can't be read.")
        n = db().execute("update slots set done=? where id=? and owner=?", (int(done), *mine)).rowcount
    return jsonify(ok=True) if n else (jsonify(error="That post isn't yours to change, or it's already gone."), 404)


@app.put("/hub/api/times")
@signed_in
def put_times():
    j = body(dict)
    times, gap = j.get("times"), j.get("gap")
    if not (isinstance(times, list) and len(times) == 7 and all(
            isinstance(d, list) and len(d) <= 12 and all(isinstance(t, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", t) for t in d)
            for d in times) and isinstance(gap, (int, float)) and not isinstance(gap, bool) and .25 <= gap <= 24):
        abort(400, "Those times can't be saved.")
    with Write():
        set_meta("times", times)
        set_meta("gap", gap)
    return jsonify(ok=True)


# ---------------------------------------------------------------- Buffer, reading only

def buffer(key, query):
    req = urllib.request.Request(BUFFER_URL, json.dumps({"query": query}).encode(), {
        "Content-Type": "application/json", "Authorization": "Bearer " + key, "User-Agent": "tims-hub"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            j = json.load(r)
    except urllib.error.HTTPError as x:
        raise RuntimeError("Buffer didn't accept the key." if x.code in (401, 403) else f"Buffer answered {x.code}.") from None
    except (OSError, ValueError):
        raise RuntimeError("Buffer isn't answering.") from None
    if j.get("errors"):
        raise RuntimeError("Buffer: " + str(j["errors"][0].get("message"))[:200])
    return j["data"]


def read_buffer(key):
    rows = []
    for org in buffer(key, "query { account { organizations { id } } }")["account"]["organizations"]:
        for status in ("scheduled", "sent"):
            data = buffer(key, "query { posts(first: 50, input: { organizationId: %s, sort: [{ field: dueAt, direction: desc }], "
                               "filter: { status: [%s] } }) { edges { node { id text dueAt status channelService } } } }"
                          % (json.dumps(org["id"]), status))
            for n in (x["node"] for x in data["posts"]["edges"]):
                if n["dueAt"]:
                    t = int(datetime.fromisoformat(n["dueAt"].replace("Z", "+00:00")).timestamp() * 1000)
                    rows.append((n["id"], n["channelService"], t, n["status"], (n["text"] or "")[:300]))
    return rows


@app.post("/hub/api/buffer/sync")
@signed_in
def sync_buffer():
    key = meta("buffer_key")
    if not key:
        return jsonify(error="Buffer isn't connected yet."), 503
    if time.time() - meta("buffer_at", 0) < 60:         # Buffer allows 150 requests in 15 minutes, one sync takes 3
        return jsonify(ok=True)
    set_meta("buffer_at", time.time())
    try:
        rows = read_buffer(key)
    except (RuntimeError, KeyError, TypeError, ValueError) as x:
        return jsonify(error=str(x) if isinstance(x, RuntimeError) else "Buffer's answer has changed, so it can't be read."), 502
    with Write() as d:
        d.execute("delete from buffer_posts")
        d.executemany("insert or replace into buffer_posts values (?,?,?,?,?)", rows)
    return jsonify(ok=True)


@app.put("/hub/api/buffer/key")
@owner_only
def buffer_key():
    """Kept on the server. No page and no backup file ever gets it back."""
    key = body(dict).get("key")
    if not isinstance(key, str) or len(key) > 500 or re.search(r"\s", key.strip()):
        abort(400, "That isn't a Buffer key.")
    with Write() as d:
        if key.strip():
            set_meta("buffer_key", key.strip())
        else:
            d.execute("delete from meta where k='buffer_key'")
            d.execute("delete from buffer_posts")
        set_meta("buffer_at", 0)
    return jsonify(ok=True)


# ---------------------------------------------------------------- Revolut, reading only, for the owner alone

BANK_KEYS = ("bank_app", "bank_state", "bank_session")      # never sent to a page, never in a backup
BANK_EVERY = 6 * 3600                                       # banks allow about 4 checks a day while the owner is away
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def count_payments(d):
    """Copies payments from the father into the debt list. An entry the owner deleted keeps its row, so it stays out."""
    rule = meta("bank_rule") or {}
    if not rule.get("name"):
        return
    rev = d.execute("select coalesce(max(rev),0) from docs").fetchone()[0]
    for t in d.execute("select * from bank_tx where cents>0 and currency='EUR' and day>=? order by day", (rule["since"],)).fetchall():
        if bank.is_from(t, rule["name"]):
            item = {"type": "paid", "amt": t["cents"] / 100, "date": t["day"], "note": t["note"] or t["name"], "src": "bank",
                    "createdAt": int(time.time() * 1000)}
            rev += d.execute("insert or ignore into docs values ('debts',?,?,?)",
                             ("bank-" + t["id"], json.dumps(item, ensure_ascii=False), rev + 1)).rowcount


def bank_sync(online=None):
    """Fetches what is new. Problems end up in bank_error, where the page shows them."""
    if not bank.lock.acquire(blocking=False):
        return
    try:
        keys, session = meta("bank_app"), meta("bank_session")
        if not keys or not session:
            return
        set_meta("bank_try", time.time())
        last = meta("bank_at")
        since = (date.fromtimestamp(last) - timedelta(days=10) if last else date.today() - timedelta(days=89)).isoformat()
        rows, balances = [], []
        for a in session["accounts"]:
            tx, balance = bank.read(keys, a, since, online)
            rows += tx
            if balance:
                balances.append(balance)
        with Write() as d:
            if (meta("bank_session") or {}).get("id") != session["id"]:     # disconnected in the meantime
                return
            d.executemany("insert or ignore into bank_tx values (:id,:day,:cents,:currency,:name,:note)", rows)
            d.execute("delete from bank_tx where day<?", ((date.today() - timedelta(days=400)).isoformat(),))
            count_payments(d)
            set_meta("bank_balances", balances)
            set_meta("bank_at", time.time())
            set_meta("bank_error", None)
    except bank.BankError as x:
        set_meta("bank_error", {"text": str(x), "ended": x.ended})
    except (KeyError, TypeError, ValueError, AttributeError):
        set_meta("bank_error", {"text": "Enable Banking's answer has changed, so it can't be read.", "ended": False})
    finally:
        bank.lock.release()


def bank_loop():
    while True:
        try:
            with app.app_context():
                if time.time() - meta("bank_try", 0) >= BANK_EVERY:
                    bank_sync()
        except Exception as x:                              # one bad round must not end the checks for good
            print("bank check failed:", type(x).__name__, file=sys.stderr, flush=True)
        time.sleep(300)


@app.get("/hub/api/bank")
@owner_only
def bank_info():
    session, error = meta("bank_session"), meta("bank_error")
    return jsonify(
        app=bool(meta("bank_app")), connected=bool(session), until=session and session["until"], at=meta("bank_at"),
        tried=meta("bank_try", 0), error=error, rule=meta("bank_rule"), balances=meta("bank_balances", []) if session else [],
        tx=[dict(t) for t in db().execute("select * from bank_tx order by day desc, rowid desc limit 200")])


@app.put("/hub/api/bank/app")
@owner_only
def bank_app():
    j = body(dict)
    id_, key = j.get("id"), j.get("key")
    if not isinstance(id_, str) or not re.fullmatch(r"[0-9a-fA-F-]{36}", id_.strip()):
        abort(400, "That isn't an application ID. It looks like 1a2b3c4d-....")
    if not isinstance(key, str) or len(key) > 10000 or "PRIVATE KEY" not in key:
        abort(400, "That isn't the key file. Pick the .pem file that Enable Banking gave you.")
    keys = {"id": id_.strip().lower(), "key": key}
    try:
        bank.call(keys, "/application")
    except bank.BankError as x:
        return jsonify(error=str(x)), 502
    set_meta("bank_app", keys)
    return jsonify(ok=True)


@app.post("/hub/api/bank/connect")
@owner_only
def bank_connect():
    keys = meta("bank_app")
    if not keys:
        abort(400, "Save the application ID and key first.")
    state = secrets.token_urlsafe(32)
    back = f"{request.headers.get('X-Forwarded-Proto', 'http')}://{request.host}/hub/api/bank/callback"
    try:
        url = bank.start(keys, state, back)
    except bank.BankError as x:
        return jsonify(error=str(x)), 502
    except (KeyError, TypeError, ValueError, AttributeError):
        return jsonify(error="Enable Banking's answer has changed, so it can't be read."), 502
    set_meta("bank_state", {"state": state, "at": time.time()})
    return jsonify(url=url)


@app.get("/hub/api/bank/callback")
def bank_callback():
    """Revolut sends the owner back here, on a phone maybe in another browser without the login cookie. So the proof is
    the secret state instead: only the owner can start this, it works once and for 30 minutes. It shows no data."""
    with Write() as d:
        want = meta("bank_state") or {}
        ok = secrets.compare_digest(want.get("state", "-").encode(), request.args.get("state", "").encode())
        ok = ok and time.time() - want.get("at", 0) < 1800
        if ok:
            d.execute("delete from meta where k='bank_state'")
    if not ok:
        return "This link is no longer valid. Open the Money tab and connect again.", 400, {"Content-Type": "text/plain; charset=utf-8"}
    try:
        if not request.args.get("code"):
            raise bank.BankError("Revolut wasn't connected, because the permission was cancelled or refused.")
        session = bank.finish(meta("bank_app"), request.args["code"])
        with Write():
            set_meta("bank_session", session)
            set_meta("bank_error", None)
            set_meta("bank_try", 0)
    except bank.BankError as x:
        set_meta("bank_error", {"text": str(x), "ended": False})
    except (KeyError, TypeError, ValueError, AttributeError):
        set_meta("bank_error", {"text": "Enable Banking's answer has changed, so it can't be read.", "ended": False})
    return redirect("/hub/#money")


@app.post("/hub/api/bank/sync")
@owner_only
def bank_now():
    if time.time() - meta("bank_try", 0) >= 60:
        # These say that the owner is looking right now, so the check doesn't use up one of the daily ones.
        bank_sync({"Psu-Ip-Address": request.headers.get("X-Forwarded-For", request.remote_addr).split(",")[-1].strip(),
                   "Psu-User-Agent": request.headers.get("User-Agent", "browser")[:300]})
    return jsonify(ok=True)


@app.put("/hub/api/bank/rule")
@owner_only
def bank_rule():
    j = body(dict)
    name, since = j.get("name"), j.get("since")
    if not isinstance(name, str) or len(name) > 80 or not isinstance(since, str) or not DAY.fullmatch(since):
        abort(400, "That name or date can't be saved.")
    if name.strip() and len(bank.words(name)) < 2:
        abort(400, "Enter the first name and surname, so nobody else's payments count.")
    with Write() as d:
        set_meta("bank_rule", {"name": name.strip(), "since": since})
        count_payments(d)
    return jsonify(ok=True)


@app.delete("/hub/api/bank")
@owner_only
def bank_off():
    """Forgets the permission, the key and the transactions. What already counted for the debt stays."""
    keys, session = meta("bank_app"), meta("bank_session")
    with Write() as d:
        d.execute("delete from meta where k like 'bank\\_%' escape '\\'")
        d.execute("delete from bank_tx")
    told = True
    if keys and session:
        try:
            bank.forget(keys, session)
        except bank.BankError:
            told = False
    return jsonify(ok=True, told=told)


# ---------------------------------------------------------------- when to repost on Vinted, for the owner alone

VINTED_COLS = ("id", "title", "cents", "uploaded", "live", "likes", "views", "seen", "reposts", "done_at")


def vinted_rows():
    return [dict(r) for r in db().execute("select * from vinted")]


def repost_plan():
    return repost.plan(vinted_rows(), meta("repost"))


@app.get("/hub/api/repost")
@owner_only
def repost_info():
    rows = vinted_rows()
    keys = meta("push_keys")
    return jsonify(plan=repost.plan(rows, meta("repost")), settings={**repost.SETTINGS, **(meta("repost") or {})},
                   at=meta("vinted_at"), all=meta("vinted_all", False), now=time.time(),
                   items=[{k: r[k] for k in ("id", "title", "cents", "uploaded", "likes", "views", "reposts")}
                          for r in rows if r["live"] and not r["done_at"]],
                   marked=[{"id": r["id"], "title": r["title"], "at": r["done_at"]} for r in rows if r["live"] and r["done_at"]],
                   devices=db().execute("select count(*) from push_devices").fetchone()[0],
                   push_error=meta("push_error"), push_key=keys and keys["public"])


@app.post("/hub/api/vinted")
@owner_only
def vinted_seen():
    """The Chrome extension sends what the owner's profile page showed them. Nothing here ever calls Vinted."""
    j = body(dict)
    raw, closed, items, now = j.get("items"), j.get("closed", []), [], int(time.time())
    if not isinstance(raw, list) or not 1 <= len(raw) <= 2000 or not isinstance(closed, list):
        abort(400, "That request can't be read.")
    for i in raw:
        n = [i.get(k) for k in ("cents", "uploaded", "likes", "views")] if isinstance(i, dict) else [None]
        if not all(isinstance(x, int) and not isinstance(x, bool) and 0 <= x < 1 << 40 for x in n) \
                or not re.fullmatch(r"\d{1,20}", str(i.get("id"))) or not isinstance(i.get("title"), str):
            abort(400, "One of the listings can't be read.")
        items.append({"id": str(i["id"]), "title": i["title"].strip()[:200], "cents": n[0], "uploaded": n[1],
                      "live": int(i.get("live") is True), "likes": n[2], "views": n[3]})
    with Write() as d:
        rows = repost.take_in({r["id"]: r for r in vinted_rows()}, items, {str(x) for x in closed}, j.get("complete") is True, now)
        d.execute("delete from vinted")
        d.executemany(f"insert into vinted values ({','.join(':' + c for c in VINTED_COLS)})", rows.values())
        set_meta("vinted_at", now)
        if j.get("complete") is True:
            set_meta("vinted_all", True)
    return jsonify(ok=True)


@app.post("/hub/api/repost/done")
@owner_only
def repost_done():
    """For a repost on the phone, which the extension only hears of later."""
    j = body(dict)
    if not isinstance(j.get("id"), str) or not isinstance(j.get("done"), bool):
        abort(400, "That request can't be read.")
    n = db().execute("update vinted set done_at=? where id=?", (int(time.time()) if j["done"] else None, j["id"])).rowcount
    return jsonify(ok=True) if n else (jsonify(error="That listing is already gone."), 404)


@app.put("/hub/api/repost/settings")
@owner_only
def repost_settings():
    j = body(dict)
    n, every, clock = j.get("count"), j.get("every"), j.get("time")
    if type(n) is not int or not 1 <= n <= 5 or type(every) is not int or not 1 <= every <= 14 \
            or not isinstance(clock, str) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", clock):
        abort(400, "Those settings can't be saved.")
    set_meta("repost", {"count": n, "every": every, "time": clock})
    return jsonify(ok=True)


def notify(title, text, link):
    """Wakes every device. They fetch the text from push_note. Returns how many got it."""
    keys, sent, error = meta("push_keys"), 0, None
    set_meta("push_note", {"title": title, "body": text, "link": link})
    for r in db().execute("select * from push_devices").fetchall():
        try:
            push.send(keys, r["endpoint"], r["site"])
            sent += 1
        except push.PushError as x:
            if x.gone:
                db().execute("delete from push_devices where endpoint=?", (r["endpoint"],))
            error = "A device no longer takes notifications. Turn them on there again." if x.gone else str(x)
    set_meta("push_error", error)
    return sent


@app.post("/hub/api/push/key")
@owner_only
def push_key():
    with Write():
        if not meta("push_keys"):
            set_meta("push_keys", push.new_keys())
        return jsonify(key=meta("push_keys")["public"])


@app.route("/hub/api/push", methods=["POST", "DELETE"])
@owner_only
def push_device():
    endpoint = body(dict).get("endpoint")
    if not isinstance(endpoint, str) or len(endpoint) > 1000 or not push.allowed(endpoint):
        abort(400, "This browser's notification service isn't supported.")
    if request.method == "DELETE":
        db().execute("delete from push_devices where endpoint=?", (endpoint,))
    else:
        db().execute("insert or replace into push_devices values (?,?)", (endpoint, "https://" + request.host))
        set_meta("push_error", None)
    return jsonify(ok=True)


@app.post("/hub/api/push/test")
@owner_only
def push_test():
    if not notify("Tim's Hub", "Notifications work. The next one comes when a repost is due.", "#repost"):
        return jsonify(error=meta("push_error") or "No device has notifications turned on."), 502
    return jsonify(ok=True)


@app.get("/hub/api/push/note")
@owner_only
def push_note():
    return jsonify(meta("push_note", {}))


def repost_check():
    p = repost_plan()
    if not repost.remind(p, meta("repost_told")) or not db().execute("select 1 from push_devices").fetchone():
        return
    first = db().execute("select title from vinted where id=?", (p["queue"][0],)).fetchone()["title"]
    n = p["left"]
    if notify(f"Repost {n} listing{'s' if n > 1 else ''} on Vinted", ("Start with " if n > 1 else "") + first, "#repost"):
        set_meta("repost_told", time.time())


def repost_loop():
    while True:
        try:
            with app.app_context():
                repost_check()
        except Exception as x:                              # one bad round must not end the reminders for good
            print("repost check failed:", type(x).__name__, file=sys.stderr, flush=True)
        time.sleep(60)


# ---------------------------------------------------------------- Claude, for the schedule alone
#
# A connector at claude.ai: the owner adds the address /hub/mcp there, logs in here and allows it once. Claude then holds
# keys that open /hub/mcp and nothing else. What it can do there is in claude.py. The sign-in is OAuth 2.1 with PKCE, as in
# modelcontextprotocol.io/specification/2025-11-25/basic/authorization. Whatever client asks, only the
# callback addresses in claude.CALLBACKS are ever accepted, so nothing has to be stored or looked up about it.

CODE_TIME, ACCESS_TIME, REFRESH_TIME = 300, 3600, 180 * 86400
CLIENT = re.compile(r"claude|https://(claude\.ai|claude\.com)/\S{1,200}")     # registered below, or Claude's own published identity
SCOPE = "schedule"


def site_url():
    return f"{request.headers.get('X-Forwarded-Proto', 'http')}://{request.host}/hub"


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def new_key(d, kind, uid, seconds, challenge="", back=""):
    key = secrets.token_urlsafe(32)
    d.execute("insert into claude_keys values (?,?,?,?,?,?)", (sha(key), kind, uid, int(time.time()) + seconds, challenge, back))
    return key


@app.get("/hub/.well-known/oauth-protected-resource")
def claude_resource():
    return jsonify(resource=site_url() + "/mcp", authorization_servers=[site_url()], scopes_supported=[SCOPE],
                   bearer_methods_supported=["header"], resource_name="Tim's Hub schedule")


@app.get("/hub/.well-known/openid-configuration")
@app.get("/hub/.well-known/oauth-authorization-server")
def claude_server():
    u = site_url()
    return jsonify(issuer=u, authorization_endpoint=u + "/oauth/authorize", token_endpoint=u + "/oauth/token",
                   registration_endpoint=u + "/oauth/register", response_types_supported=["code"],
                   grant_types_supported=["authorization_code", "refresh_token"], code_challenge_methods_supported=["S256"],
                   token_endpoint_auth_methods_supported=["none"], client_id_metadata_document_supported=True, scopes_supported=[SCOPE])


@app.post("/hub/oauth/register")
def claude_register():
    back = body(dict).get("redirect_uris")
    if not isinstance(back, list) or not back or not all(isinstance(b, str) and b in claude.CALLBACKS for b in back):
        return jsonify(error="invalid_redirect_uri", error_description="Only Claude can connect here."), 400
    return jsonify(client_id="claude", redirect_uris=back, client_name="Claude", token_endpoint_auth_method="none",
                   grant_types=["authorization_code", "refresh_token"], response_types=["code"]), 201


def claude_page(inside, status=200):
    page = ("<!DOCTYPE html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            "<title>Connect Claude</title><link rel=stylesheet href=/hub/hub.css></head><body><main><section class=wrap>"
            "<div class=card style='max-width:520px;margin:32px auto'>" + inside + "</div></section></main></body></html>")
    # The answer to the form sends the browser on to Claude, which form-action has to allow.
    return Response(page, status, mimetype="text/html", headers={
        "Cache-Control": "no-store", "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; "
        "script-src 'none'; form-action 'self' https://claude.ai https://claude.com"})


@app.route("/hub/oauth/authorize", methods=["GET", "POST"])
def claude_allow():
    q = request.form if request.method == "POST" else request.args
    back, state, challenge = q.get("redirect_uri", ""), q.get("state", ""), q.get("code_challenge", "")
    if back not in claude.CALLBACKS or not CLIENT.fullmatch(q.get("client_id", "")) or q.get("response_type") != "code" \
            or q.get("code_challenge_method") != "S256" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", challenge) \
            or q.get("resource", site_url() + "/mcp").rstrip("/") != site_url() + "/mcp":
        return claude_page("<h2>This link doesn't work</h2><p>Start again from the connector in Claude.</p>", 400)
    user = ask_login()
    here = "/hub/oauth/authorize?" + urllib.parse.urlencode({k: q[k] for k in q if k != "answer"})
    if not user:
        return claude_page("<h2>Log in first</h2><p>Log in to the website, then come back to this page and continue.</p>"
                           "<div class=row><a class=btnlink href=/login target=_blank rel=noopener>1. Log in</a> "
                           f"<a href='{html.escape(here)}'>2. I'm logged in, continue</a></div>")
    if not user["owner"]:
        return claude_page("<h2>Only the owner can connect Claude</h2><p>You're logged in with another person's password.</p>", 403)
    if request.method == "GET":
        fields = "".join(f"<input type=hidden name='{html.escape(k)}' value='{html.escape(q[k])}'>" for k in q if k != "answer")
        return claude_page(
            "<h2>Let Claude use your schedule?</h2><p>Claude will be able to read, add, change and delete your Shorts slots and gym days. "
            "It can see your friend's slots but not change them.</p><p>It can't open your sales, money, school or anything else in the hub.</p>"
            f"<p class=muted>You'll be sent back to {html.escape(urllib.parse.urlsplit(back).hostname)}. You can disconnect it "
            "any time in the hub under Tools, Backup and settings.</p>"
            f"<form method=post action=/hub/oauth/authorize>{fields}<div class=row><button class=p name=answer value=yes>Allow</button>"
            "<button name=answer value=no>Cancel</button></div></form>")
    if q.get("answer") == "yes":
        with Write() as d:
            d.execute("delete from claude_keys where until<?", (int(time.time()),))
            out = {"code": new_key(d, "code", user["id"], CODE_TIME, challenge, back)}
    else:
        out = {"error": "access_denied"}
    return redirect(back + "?" + urllib.parse.urlencode({**out, "state": state} if state else out), 303)


@app.post("/hub/oauth/token")
def claude_token():
    f, now = request.form, int(time.time())

    def no(error):
        return jsonify(error=error), 400

    kind = {"authorization_code": "code", "refresh_token": "refresh"}.get(f.get("grant_type"))
    if not kind:
        return no("unsupported_grant_type")
    with Write() as d:
        old = d.execute("select * from claude_keys where hash=? and kind=? and until>?",
                        (sha(f.get("code" if kind == "code" else "refresh_token", "")), kind, now)).fetchone()
        if not old:
            return no("invalid_grant")
        if kind == "code":
            d.execute("delete from claude_keys where hash=?", (old["hash"],))
            proof = base64.urlsafe_b64encode(hashlib.sha256(f.get("code_verifier", "").encode()).digest()).rstrip(b"=").decode()
            if not secrets.compare_digest(proof, old["challenge"]) or f.get("redirect_uri") != old["back"]:
                return no("invalid_grant")
        else:
            # Each refresh key is replaced when used. The old one lasts two more minutes, in case the answer gets lost.
            d.execute("update claude_keys set until=min(until,?) where hash=?", (now + 120, old["hash"]))
        d.execute("delete from claude_keys where until<=?", (now,))
        access, refresh = new_key(d, "access", old["uid"], ACCESS_TIME), new_key(d, "refresh", old["uid"], REFRESH_TIME)
    r = jsonify(access_token=access, token_type="Bearer", expires_in=ACCESS_TIME, refresh_token=refresh, scope=SCOPE)
    r.headers["Cache-Control"] = "no-store"
    return r


@app.route("/hub/mcp", methods=["GET", "POST", "DELETE"])
def claude_mcp():
    kind, _, key = request.headers.get("Authorization", "").partition(" ")
    row = kind.lower() == "bearer" and db().execute("select uid from claude_keys where hash=? and kind='access' and until>?",
                                                    (sha(key.strip()), int(time.time()))).fetchone()
    if not row:
        return jsonify(error="invalid_token"), 401, {
            "WWW-Authenticate": f'Bearer resource_metadata="{site_url()}/.well-known/oauth-protected-resource", scope="{SCOPE}"'}
    if request.method != "POST":
        return jsonify(error="Only POST is used here."), 405, {"Allow": "POST"}
    out = claude.answer(request.get_json(silent=True), Write, row["uid"], meta("gap", 2))
    if out is None:
        return "", 202
    set_meta("claude_at", time.time())
    return jsonify(out)


@app.route("/hub/api/claude", methods=["GET", "DELETE"])
@owner_only
def claude_info():
    if request.method == "DELETE":
        db().execute("delete from claude_keys")
    on = db().execute("select 1 from claude_keys where kind='refresh' and until>?", (int(time.time()),)).fetchone()
    return jsonify(on=bool(on), at=meta("claude_at") if on else None, url=site_url() + "/mcp")


# ---------------------------------------------------------------- backups

@app.get("/hub/api/backup")
@owner_only
def backup_timetable():
    """The shared part of a backup file. The page adds the private part, which it has anyway."""
    return jsonify(slots=[slot_row(s) for s in db().execute("select * from slots order by starts_at")],
                   times=meta("times", TIMES), gap=meta("gap", 2))


@app.post("/hub/api/restore")
@owner_only
def restore_timetable():
    """Adds posts that are missing. Times already booked stay as they are."""
    slots, n = body(dict).get("slots"), 0
    if not isinstance(slots, list) or len(slots) > 5000:
        abort(400, "That backup can't be read.")
    rows = [(*clean_slot(s), str(s.get("owner"))[:80], s.get("done") is True) for s in slots]
    with Write() as d:
        for t, title, plats, who, done in rows:
            n += d.execute("insert or ignore into slots values (?,?,?,?,?,?)",
                           (secrets.token_hex(8), who, t, title, plats, int(done))).rowcount
    return jsonify(added=n)


def write_backup():
    """One file a day, called by the timer from setup.sh."""
    folder = DATA / "backups"
    folder.mkdir(exist_ok=True)
    out, tmp = folder / time.strftime("hub-%Y-%m-%d.db"), folder / "new.tmp"
    tmp.unlink(missing_ok=True)
    with closing(connect()) as src, closing(sqlite3.connect(tmp)) as dst:
        src.backup(dst)
        dst.execute("delete from meta where k='buffer_key'")
        dst.executemany("delete from meta where k=?", [(k,) for k in BANK_KEYS + ("push_keys",)])
        dst.execute("delete from push_devices")             # useless without the key
        dst.execute("delete from claude_keys")
        dst.commit()
        dst.execute("vacuum")
        if dst.execute("pragma integrity_check").fetchone()[0] != "ok":
            raise SystemExit("The backup is damaged, so the old ones stay.")
    tmp.replace(out)
    for old in sorted(folder.glob("hub-*.db"))[:-KEEP_BACKUPS]:
        old.unlink()
    print("saved", out)


init()

if __name__ == "__main__":
    if "backup" in sys.argv:
        write_backup()
    else:
        from waitress import serve
        threading.Thread(target=bank_loop, daemon=True).start()
        threading.Thread(target=repost_loop, daemon=True).start()
        # Without this, waitress drops what Caddy says about the visitor, and every address the hub gives out starts with http.
        serve(app, host="127.0.0.1", port=PORT, threads=8, ident=None, trusted_proxy="127.0.0.1",
              trusted_proxy_headers={"x-forwarded-proto", "x-forwarded-for"})
