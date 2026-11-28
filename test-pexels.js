
const API_KEY = "DKmE4FcnSEEZqUAW9bOhSWnuvZK563fyC3JFaABHmICUAEUcb3RVGZkI";

async function test() {
  const url = "https://api.pexels.com/v1/videos/search?query=news&per_page=1";

  const res = await fetch(url, {
    headers: { Authorization: API_KEY }
  });

  console.log("\nHTTP:", res.status, res.statusText);

  if (res.ok) {
    console.log("API: FUNCIONANDO ✅");
    console.log("Límite mensual:", res.headers.get("X-Ratelimit-Limit"));
    console.log("Restantes:", res.headers.get("X-Ratelimit-Remaining"));

    const reset = res.headers.get("X-Ratelimit-Reset");
    if (reset) console.log("Reinicio:", new Date(Number(reset) * 1000).toLocaleString());

    const data = await res.json();
    console.log("Videos encontrados:", data.total_results);
  } else {
    console.log("API: ERROR ❌");
    console.log(await res.text());
  }
}

test().catch(console.error);
