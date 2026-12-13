const BASE_URL = "http://localhost:3001/api";

async function request(path, options = {}) {
  const token = localStorage.getItem("warehouse_token");
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message || "Không thể kết nối máy chủ.");
  }
  return response;
}

export async function api(path, options) {
  const response = await request(path, options);
  return response.json().catch(() => ({}));
}

export async function downloadPdf(path) {
  return (await request(path)).blob();
}

