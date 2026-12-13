// Serves the saved price history to the site at /api/prices
import { getStore } from "@netlify/blobs";

export default async () => {
  const data = (await getStore("fliptracker").get("prices", { type: "json" })) ?? { cards: {} };
  return new Response(JSON.stringify(data), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=300" },
  });
};

export const config = { path: "/api/prices" };
