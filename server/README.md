# The hub on its own server

`app.py` serves the hub under `/hub/` and keeps its data in SQLite. BrickRadar runs next to it and does the login: `app.py` asks its `/auth/check` who a visitor is.

- **Owner:** the whole hub, the same on every device.
- **Everyone else:** `crew.html` only (timetable, brick search, BrickRadar). The private data refuses them on the server, not just in the page.

Install with `sudo bash server/setup.sh` after BrickRadar's setup. Then:

- What is merged into `main` goes live within 5 minutes. A version that doesn't start is rolled back.
- The database is copied every night to `/var/lib/timshub/backups` (30 days). Those copies are on the same server, so also export a file under Tools, Backup and settings now and then.
- If the server is lost and set up again, each of the owner's devices sends its copy of the private data back by itself. The timetable comes back by importing an exported file.
- Revolut is connected in the Money tab, through Enable Banking's free mode for one's own accounts (`bank.py`). The permission lasts up to 180 days, then the owner confirms again. The key stays on the server and is left out of backups. The hub checks every 6 hours and when the tab is opened.
- Vinted reposts: the Chrome extension sends the owner's listings when they open their Vinted profile. `repost.py` decides what is due, and `push.py` notifies the owner's devices, only while something is due. The key for that is made on the server and left out of backups, so after a restore notifications have to be turned on again.
- Claude can use the schedule (Shorts slots and gym days) through a connector at claude.ai with the address `/hub/mcp`. The owner logs in and allows it once. `claude.py` holds everything Claude can do there, and nothing else in the hub is open to it. Only hashes of its keys are stored, and they are left out of backups. Disconnect it under Tools, Backup and settings.
- The Buffer key is entered under Shorts. It stays on the server and is left out of backups.

To put a nightly copy back:

    sudo systemctl stop timshub
    sudo rm -f /var/lib/timshub/hub.db-wal /var/lib/timshub/hub.db-shm
    sudo install -o timshub -g timshub -m 600 /var/lib/timshub/backups/hub-DATE.db /var/lib/timshub/hub.db
    sudo systemctl start timshub

Never put passwords, keys or personal data in this repo.
