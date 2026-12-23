# Connecting the shared timetable

The Shorts tab works on one device until this is done. Everything here fits Supabase's free plan, which pauses a project after a week without use (you can restore it from the dashboard).

1. Create an account and a project at https://supabase.com, in a European region.
2. SQL Editor: paste `schema.sql`, press Run.
3. Authentication: turn off new sign-ups, then add two users (you and your friend) with a password each, marked as confirmed.
4. SQL Editor: paste `add-people.sql`, put in the two emails and your friend's name, press Run.
5. Put the Project URL and the **publishable** key into `cloud.js`. Both are safe to publish. The secret key is not.
6. Your friend opens `crew.html` and signs in. You sign in under Shorts in the hub.

## Buffer (optional)

Edge Functions: create a function named `buffer-sync`, paste `buffer-sync.ts`, deploy it with JWT verification on. Then add a secret named `BUFFER_API_KEY` with a key from https://publish.buffer.com/settings/api. The timetable then shows what is scheduled and sent in Buffer. It only reads. Videos are still uploaded in Buffer.

## Who sees what

- Shared: planned posts, the two names, the list of times, post captions from Buffer, and the BrickRadar address (only the owner can change it). You can each change only your own posts.
- Everything else in the hub is stored on your own device and isn't sent here.
