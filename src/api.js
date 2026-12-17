// REST + WebSocket client for the VTMK SQUAD server.

export class ApiError extends Error {
  constructor(status, code, message, data) { super(message); this.status = status; this.code = code; this.data = data; }
}

/** "192.168.1.5" -> http://192.168.1.5:8080, "host:9000" -> http://host:9000, "https://x.y" stays. */
export function normalizeUrl(input) {
  let s = String(input || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + (/:\d+$/.test(s) ? s : s + ':8080');
  return s;
}

export class Api {
  constructor() { this.base = ''; this.token = ''; this.onLocked = null; this.onUnauthorized = null; }
  setServer(url) { this.base = normalizeUrl(url); }

  async req(method, path, body) {
    const headers = {};
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res;
    try { res = await fetch(this.base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); }
    catch (e) { throw new ApiError(0, 'unreachable', String(e && e.message || e)); }
    return this.finish(res);
  }

  async finish(res) {
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (res.ok) return data;
    const err = new ApiError(res.status, data?.error || 'error', data?.message || `HTTP ${res.status}`, data);
    if (res.status === 402 && this.onLocked) this.onLocked(data);
    if (res.status === 401 && this.token && this.onUnauthorized) this.onUnauthorized();
    throw err;
  }

  get(path) { return this.req('GET', path); }
  post(path, body) { return this.req('POST', path, body ?? {}); }
  patch(path, body) { return this.req('PATCH', path, body ?? {}); }
  del(path) { return this.req('DELETE', path); }

  async upload(path, file, caption) {
    const form = new FormData();
    if (caption) form.append('text', caption);
    form.append('file', file, file.name || 'file');
    let res;
    try { res = await fetch(this.base + path, { method: 'POST', headers: { authorization: `Bearer ${this.token}` }, body: form }); }
    catch (e) { throw new ApiError(0, 'unreachable', String(e && e.message || e)); }
    return this.finish(res);
  }

  fileUrl(id) { return `${this.base}/api/files/${encodeURIComponent(id)}?token=${encodeURIComponent(this.token)}`; }
  wsUrl() { return this.base.replace(/^http/i, 'ws') + `/ws?token=${encodeURIComponent(this.token)}`; }
}

/** Live event connection with automatic reconnect. */
export class Live {
  constructor(api, handlers) { this.api = api; this.h = handlers; this.ws = null; this.closed = false; this.retry = 0; this.timer = null; }
  start() { this.closed = false; this.open(); }
  open() {
    if (this.closed) return;
    let ws;
    try { ws = new WebSocket(this.api.wsUrl()); } catch { this.schedule(); return; }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.h.status?.(true); };
    ws.onmessage = (e) => { try { this.h.event(JSON.parse(e.data)); } catch { /* ignore garbage */ } };
    ws.onclose = () => { this.ws = null; this.h.status?.(false); this.schedule(); };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  schedule() {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.open(), Math.min(10000, 800 * 2 ** Math.min(this.retry++, 4)));
  }
  send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  stop() { this.closed = true; clearTimeout(this.timer); try { this.ws && this.ws.close(); } catch {} this.ws = null; }
}
