"""Sends notifications to phones and browsers with Web Push.

A push carries no text. It only wakes the hub's service worker, which then asks this server what to show, so nothing
private passes through Apple or Google. Like bank.py it signs with the openssl program and needs no extra package.
"""
import base64
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

# Addresses come from the browser, so only the real push services are ever called.
HOSTS = re.compile(r"(.+\.)?push\.apple\.com|fcm\.googleapis\.com|(.+\.)?push\.services\.mozilla\.com|(.+\.)?notify\.windows\.com")
TTL = 3 * 3600                  # a reminder that arrives the next day is no use
_tokens = {}                    # Apple wants a token to be reused for at least an hour


class PushError(Exception):
    """`gone` means this device no longer takes notifications."""
    def __init__(self, text, gone=False):
        super().__init__(text)
        self.gone = gone


def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def openssl(*args, data=b"", key=None):
    """The key goes through a pipe, so it is never in a file or in the process list."""
    fds = ()
    r = None
    try:
        if key:
            r, w = os.pipe()
            os.write(w, key.encode())
            os.close(w)
            fds, args = (r,), [f"/dev/fd/{r}" if a == "KEY" else a for a in args]
        p = subprocess.run(["openssl", *args], input=data, capture_output=True, pass_fds=fds, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        raise PushError("The server can't sign notifications: openssl isn't working.") from None
    finally:
        if r is not None:
            os.close(r)
    if p.returncode or not p.stdout:
        raise PushError("The server can't sign notifications.")
    return p.stdout


def new_keys():
    pem = openssl("ecparam", "-name", "prime256v1", "-genkey", "-noout").decode()
    # The last 65 bytes of the public key file are the point itself, which is what browsers want.
    return {"key": pem, "public": b64(openssl("ec", "-in", "KEY", "-pubout", "-outform", "DER", key=pem)[-65:])}


def raw_signature(der):
    """openssl writes the two numbers of a signature as DER, a token wants 32 bytes each."""
    out, i = b"", 2
    for _ in range(2):
        n = der[i + 1]
        out += der[i + 2:i + 2 + n].lstrip(b"\0").rjust(32, b"\0")
        i += 2 + n
    return out


def token(keys, host, site):
    old = _tokens.get((host, keys["public"]))
    if old and old[0] > time.time():
        return old[1]
    now = int(time.time())
    claims = {"aud": "https://" + host, "exp": now + 12 * 3600, "sub": site}
    text = b64(json.dumps({"typ": "JWT", "alg": "ES256"}).encode()) + "." + b64(json.dumps(claims).encode())
    sig = raw_signature(openssl("dgst", "-sha256", "-sign", "KEY", data=text.encode(), key=keys["key"]))
    _tokens[(host, keys["public"])] = (now + 10 * 3600, text + "." + b64(sig))
    return text + "." + b64(sig)


def allowed(endpoint):
    try:
        u = urllib.parse.urlsplit(endpoint)
        return u.scheme == "https" and u.port in (None, 443) and not u.username and bool(HOSTS.fullmatch(u.hostname or ""))
    except (ValueError, TypeError, AttributeError):
        return False


def send(keys, endpoint, site):
    if not allowed(endpoint):
        raise PushError("That isn't a known push service.", gone=True)
    host = urllib.parse.urlsplit(endpoint).hostname
    req = urllib.request.Request(endpoint, b"", {
        "TTL": str(TTL), "Urgency": "normal", "Content-Type": "application/octet-stream",
        "Authorization": f"vapid t={token(keys, host, site)}, k={keys['public']}"})
    try:
        with urllib.request.urlopen(req, timeout=20):
            pass
    except urllib.error.HTTPError as x:
        reason = re.sub(r"[^\w .-]", "", x.read(300).decode("utf-8", "replace"))[:80]
        raise PushError(f"{host} answered {x.code} {reason}".strip(), gone=x.code in (404, 410)) from None
    except OSError:
        raise PushError(f"{host} isn't answering.") from None
