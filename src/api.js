// Small fetch helper: JSON in, JSON out, readable errors.
export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(method, url, body, headers = {}) {
  let r;
  try {
    r = await fetch(url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('Cannot reach the academy server. Check the Wi-Fi and that the admin laptop is on.', 0);
  }
  let data = null;
  try { data = await r.json(); } catch { /* empty body */ }
  if (!r.ok) {
    if (r.status === 401) window.dispatchEvent(new CustomEvent('tl-auth-lost', { detail: url }));
    throw new ApiError(data?.error || `Error ${r.status}`, r.status);
  }
  return data;
}

export const get = (u) => api('GET', u);
export const post = (u, b) => api('POST', u, b || {});
export const put = (u, b) => api('PUT', u, b || {});
export const del = (u) => api('DELETE', u);
