// Runs on a schedule (no browser needed). Refreshes prices, adds today's point, and auto-discovers new cards.
import { getStore } from "@netlify/blobs";

const API = "https://api.pokemontcg.io/v2/";
const MAX_TRACKED = 300;
const bestOf = (x) => {
  let b = null;
  for (const [v, p] of Object.entries(x.tcgplayer?.prices ?? {}))
    if (p?.market && (!b || p.market > b.p)) b = { v, p: p.market, lo: p.low, hi: p.high };
  return b;
};

export default async () => {
  const store = getStore("fliptracker");
  const headers = process.env.POKEMONTCG_API_KEY ? { "X-Api-Key": process.env.POKEMONTCG_API_KEY } : {};
  const get = async (path) => {
    let err;
    for (let a = 0; a < 3; a++) {
      try {
        const r = await fetch(API + path, { headers });
        if (r.ok) return (await r.json()).data;
        err = new Error("HTTP " + r.status);
      } catch (e) { err = e; }
      await new Promise((s) => setTimeout(s, 2000 * (a + 1)));
    }
    throw err;
  };
  const tracked = (await store.get("tracked", { type: "json" })) ?? [];
  const out = (await store.get("prices", { type: "json" })) ?? { cards: {} };

  // 1) Always be adding: top 15 priced cards from each of the 2 newest sets
  try {
    for (const s of await get("sets?orderBy=-releaseDate&pageSize=2")) {
      const cards = await get("cards?pageSize=250&q=" + encodeURIComponent("set.id:" + s.id));
      cards.map((x) => ({ id: x.id, b: bestOf(x) })).filter((r) => r.b)
        .sort((a, b) => b.b.p - a.b.p).slice(0, 15)
        .forEach((r) => { if (tracked.length < MAX_TRACKED && !tracked.includes(r.id)) tracked.push(r.id); });
    }
  } catch (e) { console.log("discovery skipped:", e.message); }

  // 2) Refresh every tracked card and add today's price point
  const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
  const batches = [];
  for (let i = 0; i < tracked.length; i += 40) batches.push(tracked.slice(i, i + 40));
  const results = await Promise.allSettled(
    batches.map((ids) => get("cards?pageSize=250&q=" + encodeURIComponent(ids.map((i) => "id:" + i).join(" OR ")))));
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
