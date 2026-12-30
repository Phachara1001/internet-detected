async function request(url, options = {}) {
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(url, {
    ...options,
    headers,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message =
      (data && typeof data === 'object' && data.error) || `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

function toQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export const api = {
  getHealth: () => request('/api/health'),

  // Setup & Roster
  getSetupStatus: () => request('/api/setup/status'),
  getNetworkInterfaces: () => request('/api/setup/interfaces'),
  selectCompetitionNetwork: (payload) =>
    request('/api/setup/network', { method: 'POST', body: payload }),
  lockRoster: (payload = {}) =>
    request('/api/setup/lock', { method: 'POST', body: payload }),
  unlockRoster: () => request('/api/setup/unlock', { method: 'POST' }),

  // Machines
  getMachines: (role = 'ALL', includeIgnored = false) =>
    request(`/api/machines${toQuery({ role, includeIgnored })}`),
  getMachine: (id) => request(`/api/machines/${id}`),
  renameMachine: (id, custom_name) =>
    request(`/api/machines/${id}`, { method: 'PATCH', body: { custom_name } }),
  approveMachine: (id, custom_name) =>
    request(`/api/machines/${id}/approve`, {
      method: 'POST',
      body: custom_name !== undefined ? { custom_name } : {},
    }),
  ignoreMachine: (id) => request(`/api/machines/${id}/ignore`, { method: 'POST' }),
  blockMachine: (id) => request(`/api/machines/${id}/block`, { method: 'POST' }),
  acknowledgeMachine: (id) => request(`/api/machines/${id}/acknowledge`, { method: 'POST' }),
  deleteMachine: (id) => request(`/api/machines/${id}`, { method: 'DELETE' }),

  // Machine Inspector Logs
  getConnectionLogs: (id, params = {}) =>
    request(`/api/machines/${id}/connection-logs${toQuery(params)}`),
  getTrafficLogs: (id, params = {}) =>
    request(`/api/machines/${id}/traffic-logs${toQuery(params)}`),
  getGitLogs: (id, params = {}) =>
    request(`/api/machines/${id}/git-logs${toQuery(params)}`),
  getMachineDnsLogs: (id, params = {}) =>
    request(`/api/machines/${id}/dns-logs${toQuery(params)}`),
  getWindowLogs: (id, params = {}) =>
    request(`/api/machines/${id}/window-logs${toQuery(params)}`),

  // Global DNS
  getDnsStatus: () => request('/api/dns/status'),
  getGlobalDnsLogs: (params = {}) => request(`/api/dns/logs${toQuery(params)}`),
  getDnsCache: (limit = 200) => request(`/api/dns/cache${toQuery({ limit })}`),
};
