// Planning Center Services: read a plan's order of service so it can be turned
// into the presenter's schedule. Uses a Personal Access Token (App ID + secret).
// Host can be overridden for tests (PCO_HOST, PCO_INSECURE=1 allows http).
const https = require('node:https');
const http = require('node:http');

function request(pathAndQuery, appId, secret) {
  const base = new URL(process.env.PCO_HOST || 'https://api.planningcenteronline.com');
  const lib = base.protocol === 'http:' && process.env.PCO_INSECURE === '1' ? http : https;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      hostname: base.hostname, port: base.port || undefined, path: pathAndQuery, method: 'GET', timeout: 12000,
      headers: { Authorization: 'Basic ' + Buffer.from(`${appId}:${secret}`).toString('base64'), Accept: 'application/json', 'User-Agent': 'worship-presenter' },
    }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; if (body.length > 4e6) req.destroy(new Error('Response too large')); });
      res.on('end', () => {
        if (res.statusCode === 401 || res.statusCode === 403) return reject(Object.assign(new Error('Planning Center rejected the App ID / secret'), { code: 'auth' }));
        if (res.statusCode >= 400) return reject(new Error('Planning Center answered ' + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('Planning Center sent something unexpected')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Planning Center did not answer in time')));
    req.on('error', reject);
    req.end();
  });
}

// Upcoming plans across all service types, soonest first.
async function listPlans(appId, secret) {
  const types = await request('/services/v2/service_types?per_page=25', appId, secret);
  const out = [];
  for (const t of (types.data || []).slice(0, 10)) {
    const plans = await request(`/services/v2/service_types/${encodeURIComponent(t.id)}/plans?filter=future&order=sort_date&per_page=6`, appId, secret);
    for (const p of plans.data || []) {
      const a = p.attributes || {};
      out.push({ id: p.id, typeId: t.id, typeName: (t.attributes || {}).name || '', title: a.title || a.dates || 'Service', dates: a.dates || '', sortDate: a.sort_date || '' });
    }
  }
  return out.sort((x, y) => String(x.sortDate).localeCompare(String(y.sortDate))).slice(0, 30);
}

// The plan's items as a flat list: { kind: 'song'|'item'|'header'|'media', title, note, length }.
async function planItems(typeId, planId, appId, secret) {
  const r = await request(`/services/v2/service_types/${encodeURIComponent(typeId)}/plans/${encodeURIComponent(planId)}/items?per_page=100`, appId, secret);
  return (r.data || []).map((i) => {
    const a = i.attributes || {};
    return {
      kind: a.item_type === 'song' ? 'song' : a.item_type === 'header' ? 'header' : a.item_type === 'media' ? 'media' : 'item',
      title: String(a.title || '').trim(), note: String(a.description || '').trim(), length: Number(a.length) || 0,
    };
  }).filter((i) => i.title);
}

module.exports = { listPlans, planItems };
