
const axios = require("axios");

const BASE_URL = "https://african-buffalo-v1-02.qianxu168.com";

const client = axios.create({
  timeout: 15000,
  maxRedirects: 5,
  validateStatus: () => true,
  headers: {
    "User-Agent": "Buffalo-Standalone-API-Test/1.0",
    Accept: "text/html,application/json,*/*",
  },
});

async function test(name, method, url, config = {}) {
  console.log(`\n===== ${name} =====`);

  try {
    const response = await client.request({
      method,
      url,
      ...config,
    });

    console.log("HTTP:", response.status);
    console.log("Content-Type:", response.headers["content-type"] || "unknown");
    console.log("Final URL:", response.request?.res?.responseUrl || url);

    const body =
      typeof response.data === "string"
        ? response.data.slice(0, 5000)
        : JSON.stringify(response.data, null, 2).slice(0, 5000);

    console.log("Response:", body);
  } catch (error) {
    console.log("ERROR:", error.code || error.message);
  }
}

(async () => {
  await test("GAME FRONTEND", "GET", `${BASE_URL}/`);

  await test("COMMON API ROUTES", "GET", `${BASE_URL}/api`);

  await test("HEALTH CHECK", "GET", `${BASE_URL}/health`);

  await test("ROBOTS TXT", "GET", `${BASE_URL}/robots.txt`);

  await test("FAVICON", "GET", `${BASE_URL}/favicon.ico`);
})();
