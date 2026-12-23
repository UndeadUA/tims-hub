"""Reads bank accounts through Enable Banking (https://enablebanking.com/docs/api). Reading only: it can't move money.

Its free restricted mode serves the accounts that the app's owner has linked to it in their control panel.
Tokens are signed with the openssl program, so the server needs no extra Python package.
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

API = os.environ.get("HUB_BANK_URL", "https://api.enablebanking.com")
BANK, COUNTRY = os.environ.get("HUB_BANK_NAME", "Revolut"), os.environ.get("HUB_BANK_COUNTRY", "DE")
MAX_PAGES = 40
MAX_CONSENT = 180 * 86400


class BankError(Exception):
    """Its text is shown to the owner. `ended` means the permission is gone and has to be given again."""
    def __init__(self, text, ended=False):
        super().__init__(text)
        self.ended = ended


def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=")


def token(app_id, pem):
    now = int(time.time())
    head = {"typ": "JWT", "alg": "RS256", "kid": app_id}
    claims = {"iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": now, "exp": now + 600}
    text = b64(json.dumps(head).encode()) + b"." + b64(json.dumps(claims).encode())
    # The key goes through a pipe, so it is never in a file or in the process list. A key is far smaller than the pipe.
    r, w = os.pipe()
    try:
        os.write(w, pem.encode())
        os.close(w)
        w = None
        p = subprocess.run(["openssl", "dgst", "-sha256", "-sign", f"/dev/fd/{r}"], input=text, capture_output=True,
                           pass_fds=(r,), timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        raise BankError("The server can't sign requests: openssl isn't working.") from None
    finally:
        os.close(r)
        if w is not None:
            os.close(w)
    if p.returncode or not p.stdout:
        raise BankError("That key file can't be used. Pick the .pem file that Enable Banking gave you.")
    return (text + b"." + b64(p.stdout)).decode()


def call(app, path, body=None, method=None, online=None):
    req = urllib.request.Request(API + path, None if body is None else json.dumps(body).encode(), {
        "Authorization": "Bearer " + token(app["id"], app["key"]), "Content-Type": "application/json",
        "Accept": "application/json", "User-Agent": "tims-hub", **(online or {})}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as x:
        try:
            j = json.load(x)
        except (OSError, ValueError):
            j = {}
        code, text = (str(j.get(k) or "") for k in ("error", "message")) if isinstance(j, dict) else ("", "")
        if x.code == 429:
            raise BankError("Revolut allows only a few checks a day. The next one works in a few hours.") from None
        if re.search(r"(EXPIRED|CLOSED|REVOKED|INVALID)_SESSION|SESSION_(EXPIRED|CLOSED|REVOKED)", code):
            raise BankError("The permission has ended. Connect Revolut again.", ended=True) from None
        raise BankError(f"Enable Banking said: {(text or code or 'error')[:200]} ({x.code})") from None
    except (OSError, ValueError):
        raise BankError("Enable Banking isn't answering. Try again later.") from None


def start(app, state, back):
    """The address where the owner gives permission in Revolut."""
    banks = call(app, "/aspsps?" + urllib.parse.urlencode({"country": COUNTRY, "psu_type": "personal"}))["aspsps"]
    bank = next((b for b in banks if b["name"].casefold() == BANK.casefold()), None)
    if not bank:
        raise BankError(f"Enable Banking doesn't list {BANK} for {COUNTRY} right now.")
    allowed = min(int(bank.get("maximum_consent_validity") or MAX_CONSENT), MAX_CONSENT)
    until = datetime.now(timezone.utc) + timedelta(seconds=allowed - min(3600, allowed // 10))
    url = str(call(app, "/auth", {
        "access": {"valid_until": until.isoformat(timespec="seconds")}, "aspsp": {"name": bank["name"], "country": COUNTRY},
        "state": state, "redirect_url": back, "psu_type": "personal"})["url"])
    if not url.startswith("https://"):
        raise BankError("Enable Banking sent a strange address, so I stopped.")
    return url


def finish(app, code):
    j = call(app, "/sessions", {"code": code})
    accounts = [{"uid": a["uid"], "hash": a.get("identification_hash") or a["uid"], "name": str(a.get("name") or "")[:60],
                 "currency": str(a.get("currency") or "")[:3]} for a in j["accounts"] if a.get("uid")]
    if not accounts:
        raise BankError("Revolut is connected, but no account came with it. Link your account to the app in Enable Banking first.")
    return {"id": j["session_id"], "until": (j.get("access") or {}).get("valid_until"), "accounts": accounts}


def forget(app, session):
    call(app, "/sessions/" + urllib.parse.quote(session["id"], safe=""), method="DELETE")


def cents(amount):
    try:
        return int((Decimal(str(amount)) * 100).to_integral_value())
    except InvalidOperation:
        raise BankError("Revolut sent an amount that can't be read.") from None


def read(app, account, since, online=None):
    """(booked transactions since that day, balance in cents or None). Amounts are positive when money came in."""
    path = "/accounts/" + urllib.parse.quote(account["uid"], safe="")
    out, seen, more = [], {}, None
    for _ in range(MAX_PAGES):
        q = {"date_from": since, **({"continuation_key": more} if more else {})}
        j = call(app, path + "/transactions?" + urllib.parse.urlencode(q), online=online)
        for t in j.get("transactions") or []:
            day = t.get("booking_date") or t.get("transaction_date") or t.get("value_date")
            if t.get("status") != "BOOK" or not day:
                continue
            came_in = t.get("credit_debit_indicator") == "CRDT"
            money = t["transaction_amount"]
            amount = abs(cents(money["amount"])) * (1 if came_in else -1)
            name = str(((t.get("debtor") if came_in else t.get("creditor")) or {}).get("name") or "").strip()[:100]
            note = " ".join(str(x) for x in t.get("remittance_information") or []).strip()[:200]
            # Not every bank gives a lasting reference. Then the content is the identity, and equal ones are counted.
            ref = t.get("entry_reference")
            key = [account["hash"], ref] if ref else [account["hash"], day, amount, money["currency"], name, note]
            if not ref:
                k = json.dumps(key)
                seen[k] = seen.get(k, 0) + 1
                key.append(seen[k])
            out.append({"id": hashlib.sha256(json.dumps(key).encode()).hexdigest()[:24], "day": day[:10], "cents": amount,
                        "currency": str(money["currency"])[:3], "name": name, "note": note})
        more = j.get("continuation_key")
        if not more:
            break
    else:
        raise BankError("Revolut sent more pages than expected, so I stopped.")
    found = {b.get("balance_type"): b["balance_amount"] for b in call(app, path + "/balances", online=online).get("balances") or []}
    best = next((found[k] for k in ("ITAV", "CLAV", "ITBD", "CLBD", "XPCD") if k in found), None)
    return out, best and {"cents": cents(best["amount"]), "currency": str(best["currency"])[:3]}


def words(text):
    return set(re.findall(r"\w+", str(text).casefold()))


def is_from(tx, who):
    """True if every word of the name is in the sender or the reference, so a shared surname alone isn't enough."""
    want = words(who)
    return bool(want) and want <= words(tx["name"] + " " + tx["note"])


lock = threading.Lock()
