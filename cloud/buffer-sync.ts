// Supabase Edge Function "buffer-sync": copies scheduled and sent posts from Buffer into buffer_posts.
// Needs one secret, BUFFER_API_KEY. Leave "Verify JWT" on. It only reads from Buffer and never posts.
const URL_ = Deno.env.get("SUPABASE_URL")!;
const named = (dict: string, legacy: string) => {
  try { return JSON.parse(Deno.env.get(dict) || "{}").default || Deno.env.get(legacy)!; }
  catch { return Deno.env.get(legacy)!; }
};
const PUBLIC_KEY = named("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
const SECRET_KEY = named("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function buffer(query: string) {
  const res = await fetch("https://api.buffer.com", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("BUFFER_API_KEY")}` },
    body: JSON.stringify({ query }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.errors) throw new Error("Buffer: " + (json.errors?.[0]?.message || res.status));
  return json.data;
}

// Writes with the secret key, which skips the access rules. New-style keys are not JWTs, so they go in apikey only.
async function admin(path: string, init: RequestInit) {
  const headers: Record<string, string> = { apikey: SECRET_KEY, "Content-Type": "application/json", ...(init.headers as Record<string, string>) };
  if (SECRET_KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${SECRET_KEY}`;
  const res = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers });
  if (!res.ok) throw new Error("Database: " + (await res.text()));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // Ask the database as the caller: people who aren't members get no rows.
    const who = await fetch(`${URL_}/rest/v1/members?select=user_id&limit=1`, {
      headers: { apikey: PUBLIC_KEY, Authorization: req.headers.get("Authorization") || "" },
    });
    if (!who.ok || !(await who.json()).length) return reply(403, { error: "Not a member" });
    if (!Deno.env.get("BUFFER_API_KEY")) return reply(503, { error: "BUFFER_API_KEY is not set" });

    const { account } = await buffer("query { account { organizations { id } } }");
    const now = new Date().toISOString();
    const rows: { id: string; service: string; due_at: string; status: string; body: string; synced_at: string }[] = [];
    for (const org of account.organizations) {
      for (const status of ["scheduled", "sent"]) {
        const data = await buffer(
          `query { posts(first: 50, input: { organizationId: ${JSON.stringify(org.id)},
            sort: [{ field: dueAt, direction: desc }], filter: { status: [${status}] } }) {
            edges { node { id text dueAt status channelService } } } }`,
        );
        for (const { node } of data.posts.edges) {
          if (node.dueAt) rows.push({ id: node.id, service: node.channelService, due_at: node.dueAt, status: node.status, body: (node.text || "").slice(0, 300), synced_at: now });
        }
      }
    }
    if (rows.length) {
      await admin("buffer_posts", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rows) });
    }
    // Whatever Buffer no longer returns was deleted, moved out or is old.
    await admin(`buffer_posts?synced_at=lt.${encodeURIComponent(now)}`, { method: "DELETE" });
    return reply(200, { posts: rows.length });
  } catch (e) {
    return reply(502, { error: (e as Error).message });
  }
});
