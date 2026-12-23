"""Decides which Vinted listings to repost, when, and how many at a time. No web or database access in here.

Vinted's terms (section 6) forbid deleting and re-listing the same item several times, or many items in bulk, without
naming a number. So a go is small, an item is only suggested once, and after that the advice is a lower price.
"""
import time
from datetime import datetime, timedelta

OLD_DAYS = 30                   # the same limit as in the hub and in the Chrome extension
LIKED = 3                       # a repost wipes the likes, so from this many on a lower price is the better move
IGNORED_WAIT = 3 * 86400
WINDOW = 3 * 3600               # a reminder never comes later than this after the chosen time
SETTINGS = {"count": 2, "every": 1, "time": "18:00"}


def same(title):
    return " ".join(title.lower().split())


def day(t):
    return datetime.fromtimestamp(t).date()


def at(date, clock):
    h, m = map(int, clock.split(":"))
    return datetime(date.year, date.month, date.day, h, m).timestamp()


def take_in(rows, items, closed, complete, now):
    """rows: what is stored, by id. items: what the extension saw, `complete` if that was every page. Returns the new rows."""
    rows = {k: r for k, r in rows.items() if k not in closed}       # sold, which is not a repost
    new = dict(rows)
    for i in items:
        # Marked as reposted, but Vinted still shows the old one: then it wasn't, so the mark goes.
        new[i["id"]] = {**i, "seen": now, "reposts": rows[i["id"]]["reposts"] if i["id"] in rows else 0, "done_at": None}
    seen, taken = {i["id"] for i in items}, set()
    # A listing that is missing, while one with its title was uploaded after it was last seen, was reposted.
    for r in sorted(rows.values(), key=lambda x: x["uploaded"]):
        if r["id"] in seen:
            continue
        n = next((x for x in new.values() if x["id"] in seen and x["id"] not in taken and x["uploaded"] > r["seen"]
                  and same(x["title"]) == same(r["title"])), None)
        if n:
            taken.add(n["id"])
        if complete:
            del new[r["id"]]
            if n:
                n["reposts"] = r["reposts"] + 1
        elif n:                 # it may still turn up on a page that wasn't opened yet
            new[r["id"]] = {**r, "done_at": n["uploaded"]}
    return new


def plan(rows, settings, now=None):
    now = now or time.time()
    s = {**SETTINGS, **(settings or {})}
    today, live = day(now), [r for r in rows if r["live"]]
    waiting = [r for r in live if not r["done_at"]]
    old = sorted((r for r in waiting if now - r["uploaded"] >= OLD_DAYS * 86400), key=lambda r: r["uploaded"])
    price = [r for r in old if r["likes"] >= LIKED or r["reposts"]]
    queue = [r for r in old if r not in price]
    # Every upload counts, also a brand-new listing: Vinted sees both.
    up = {(same(r["title"]), day(r["uploaded"])) for r in waiting}
    moves = [r["uploaded"] for r in waiting] + [
        r["done_at"] for r in live if r["done_at"] and (same(r["title"]), day(r["done_at"])) not in up]
    done = sum(day(t) == today for t in moves)
    left = max(0, min(s["count"] - done, len(queue)))
    last = max((day(t) for t in moves), default=None)
    if not queue:
        # What has likes or was reposted before never comes up for a repost.
        young = [r["uploaded"] for r in waiting if r not in old and r["likes"] < LIKED and not r["reposts"]]
        date = day(min(young) + OLD_DAYS * 86400) if young else None
        # On that day it only turns 30 days old at the hour it was uploaded.
        if date and at(date, s["time"]) < min(young) + OLD_DAYS * 86400:
            date += timedelta(days=1)
    elif left and done:
        date = today
    else:
        date = max(today, last + timedelta(days=s["every"])) if last else today
    next_at = at(date, s["time"]) if date else None
    return {"queue": [r["id"] for r in queue], "price": [r["id"] for r in price], "done": done, "left": left,
            "count": min(s["count"], len(queue)), "next": next_at, "due": bool(queue) and next_at <= now,
            "last": max(moves, default=0), "goes": -(-len(queue) // s["count"])}


def remind(p, notified, now=None):
    """Only when there is something to do, once a day, and not again for three days if the last one was ignored."""
    now = now or time.time()
    if not p["due"] or now - p["next"] > WINDOW:
        return False
    if notified and (day(notified) == day(now) or (p["last"] < notified and now - notified < IGNORED_WAIT - 3600)):
        return False
    return True
