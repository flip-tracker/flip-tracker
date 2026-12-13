// Runs on a schedule (no browser needed). Refreshes prices, adds today's point, and auto-discovers new cards.
import { getStore } from "@netlify/blobs";

// Main price service first; a compatible backup is tried only if the main one keeps failing.
const BASES = ["https://api.pokemontcg.io/v2/", "https://api.carddex.dev/compat/pokemontcg/v2/"];
const FIELDS = "&select=id,name,set,images,tcgplayer";
const MAX_TRACKED = 300;
const bestOf = (x) => {
  let b = null;
  for (const [v, p] of Object.entries(x.tcgplayer?.prices ?? {}))
    if (p?.market && (!b || p.market > b.p)) b = { v, p: p.market, lo: p.low, hi: p.high };
  return b;
};

export default async () => {
  const store = getStore("fliptracker");
  const key = process.env.POKEMONTCG_API_KEY;
  const get = async (path, ms = 6000) => {
    let err;
    for (let i = 0; i < BASES.length; i++) {
      for (let a = 0; a < 2; a++) {
        try {
          // the API key only goes to the main service, never to the backup
          const headers = key && i === 0 ? { "X-Api-Key": key } : {};
          const r = await fetch(BASES[i] + path, { headers, signal: AbortSignal.timeout(ms) });
          if (r.ok) return (await r.json()).data;
          err = new Error("HTTP " + r.status + " from " + new URL(BASES[i]).host);
        } catch (e) { err = e; }
      }
    }
    throw err;
  };
  const tracked = (await store.get("tracked", { type: "json" })) ?? [];
  const out = (await store.get("prices", { type: "json" })) ?? { cards: {} };
  const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);

  // 1) Always be adding: top 15 priced cards from each of the 2 newest sets (once a day, best effort, max 12s)
  const discover = async () => {
    for (const s of await get("sets?orderBy=-releaseDate&pageSize=2")) {
      const cards = await get("cards?pageSize=250&q=" + encodeURIComponent("set.id:" + s.id) + FIELDS);
      cards.map((x) => ({ id: x.id, b: bestOf(x) })).filter((r) => r.b)
        .sort((a, b) => b.b.p - a.b.p).slice(0, 15)
        .forEach((r) => { if (tracked.length < MAX_TRACKED && !tracked.includes(r.id)) tracked.push(r.id); });
    }
    out.discovered = today;
  };
  if (out.discovered !== today || tracked.length < 20) {
    try { await Promise.race([discover(), new Promise((_, rej) => setTimeout(() => rej(new Error("took too long")), 12000))]); }
    catch (e) { console.log("discovery skipped:", e.message); }
  }

  // 2) Refresh every tracked card and add today's price point
  const batches = [];
  for (let i = 0; i < tracked.length; i += 40) batches.push(tracked.slice(i, i + 40));
  const results = await Promise.allSettled(
    batches.map((ids) => get("cards?pageSize=250&q=" + encodeURIComponent(ids.map((i) => "id:" + i).join(" OR ")) + FIELDS, 8000)));
  let n = 0;
  for (const r of results) {
    if (r.status !== "fulfilled") { console.log("batch failed:", r.reason?.message); continue; }
    for (const x of r.value) {
      const b = bestOf(x);
      if (!b) continue;
      const e = (out.cards[x.id] ??= { name: x.name, set: x.set?.name, img: x.images?.small, hist: [] });
      e.v = b.v;
      e.hist = e.hist.filter((p) => new Date(p[0]).toISOString().slice(0, 10) !== today);
      e.hist.push([now, b.p, b.lo, b.hi]);
      e.hist = e.hist.slice(-180);
      n++;
    }
  }
  if (n) out.updated = now;
  await store.setJSON("prices", out);
  await store.setJSON("tracked", tracked);
  console.log(`Updated ${n} of ${tracked.length} cards`);
};

export const config = { schedule: "0 */6 * * *" };
