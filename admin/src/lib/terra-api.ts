// Calls to the FastAPI admin endpoints.
const API = process.env.TERRA_API_URL ?? "http://localhost:8000";
const ADMIN_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

async function adminFetch(path: string, opts?: RequestInit) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": ADMIN_KEY,
      ...opts?.headers,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json();
}

export async function listPendingBases() {
  return adminFetch("/v1/admin/bases/pending");
}

export async function approveBase(baseId: string) {
  return adminFetch(`/v1/admin/bases/${baseId}/approve`, { method: "POST" });
}

export async function rejectBase(baseId: string) {
  return adminFetch(`/v1/admin/bases/${baseId}/reject`, { method: "POST" });
}

export async function listSpoofingFlags() {
  return adminFetch("/v1/admin/spoofing/flags");
}

export async function reviewFlag(flagId: string) {
  return adminFetch(`/v1/admin/spoofing/flags/${flagId}/review`, { method: "POST" });
}
