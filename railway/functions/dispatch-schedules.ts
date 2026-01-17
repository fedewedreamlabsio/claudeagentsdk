const backendUrl = (process.env.BACKEND_URL ?? "").trim();
const runnerToken = (process.env.RUNNER_TOKEN ?? "").trim();
const limit = (process.env.DISPATCH_LIMIT ?? "200").trim();

if (!backendUrl) {
  console.error("BACKEND_URL is required");
  process.exit(1);
}

if (!runnerToken) {
  console.error("RUNNER_TOKEN is required");
  process.exit(1);
}

const baseUrl = backendUrl.replace(/\/+$/, "");
const endpoint = `${baseUrl}/api/schedules/dispatch?limit=${encodeURIComponent(limit)}`;

let response: Response;
try {
  response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "X-Runner-Token": runnerToken,
    },
  });
} catch (err) {
  console.error("Dispatch request failed", err);
  process.exit(1);
}

const body = await response.text();
console.log(
  JSON.stringify({
    status: response.status,
    body,
  })
);

if (!response.ok) {
  process.exit(1);
}
