// The site posts the card ids you track here, so the scheduled job keeps them updated. /api/track
import { getStore } from "@netlify/blobs";

export default async (req) => {
  const store = getStore("fliptracker");
  const tracked = (await store.get("tracked", { type: "json" })) ?? [];
  if (req.method !== "POST") return Response.json({ tracked: tracked.length });
  let ids = [];
  try { ids = (await req.json()).ids ?? []; } catch { return new Response("Bad request", { status: 400 }); }
  let added = 0;
  for (const id of ids)
    if (typeof id === "string" && /^[\w-]{2,24}$/.test(id) && !tracked.includes(id) && tracked.length < 300) { tracked.push(id); added++; }
  if (added) await store.setJSON("tracked", tracked);
  return Response.json({ added, tracked: tracked.length });
};

export const config = { path: "/api/track" };
