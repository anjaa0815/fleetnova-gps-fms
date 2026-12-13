// Centralized API Client for Hutuch GPS REST Endpoints

const BASE_URL = '/api';

// While the platform owner works inside a customer organization, every request names it (see AuthContext)
export const ACT_AS_KEY = 'fleetnova_act_org';
const actAsHeader = () => {
  const orgId = localStorage.getItem(ACT_AS_KEY);
  return orgId ? { 'X-Act-As-Org': orgId } : {};
};

export async function apiRequest(endpoint, method = 'GET', data = null, customHeaders = {}) {
  const token = localStorage.getItem('fleetnova_token');

  const headers = {
    'Content-Type': 'application/json',
    ...actAsHeader(),
    ...customHeaders
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const config = {
    method,
    headers
  };

  if (data && (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE')) {
    config.body = JSON.stringify(data);
  }

  try {
    const res = await fetch(`${BASE_URL}${endpoint}`, config);
    const json = await res.json();

    if (!res.ok) {
      const errorMsg = json?.message || `Request failed with status ${res.status}`;
      const apiError = new Error(errorMsg);
      apiError.status = res.status;
      apiError.code = json?.code;
      apiError.retryAfter = json?.retryAfter;
      throw apiError;
    }

    return json;
  } catch (err) {
    console.error(`[API Error] ${method} ${endpoint}:`, err.message);
    throw err;
  }
}

// Authentication API
export const authApi = {
  login: (credentials) => apiRequest('/auth/login', 'POST', credentials),
  register: (userData) => apiRequest('/auth/register', 'POST', userData),
  getMe: () => apiRequest('/auth/me', 'GET'),
  updateProfile: (profileData) => apiRequest('/auth/profile', 'PUT', profileData),
  verifyEmail: (token) => apiRequest('/auth/verify-email', 'POST', { token }),
  resendVerification: (email) => apiRequest('/auth/resend-verification', 'POST', { email }),
  forgotPassword: (email, lang) => apiRequest('/auth/forgot-password', 'POST', { email, lang }),
  resetPassword: (token, password) => apiRequest('/auth/reset-password', 'POST', { token, password }),
  getAllUsers: () => apiRequest('/auth/users', 'GET'),
  createUser: (userData) => apiRequest('/auth/users', 'POST', userData),
  updateAlertChannels: (id, channels) => apiRequest(`/auth/users/${id}/alert-channels`, 'PUT', channels),
  updateUserStatus: (id, statusData) => apiRequest(`/auth/users/${id}/status`, 'PUT', statusData)
};

// GPS devices & tracking API
export const deviceApi = {
  getAll: () => apiRequest('/devices'),
  create: (data) => apiRequest('/devices', 'POST', data),
  update: (id, data) => apiRequest(`/devices/${id}`, 'PUT', data),
  delete: (id) => apiRequest(`/devices/${id}`, 'DELETE'),
  connectionInfo: () => apiRequest('/devices/connection-info'),
  data: (id) => apiRequest(`/devices/${id}/data`),
  commands: (id) => apiRequest(`/devices/${id}/commands`),
  sendCommand: (id, data) => apiRequest(`/devices/${id}/commands`, 'POST', data),
  cancelCommand: (id, commandId) => apiRequest(`/devices/${id}/commands/${commandId}/cancel`, 'POST')
};

// Billing (QPay)
export const billingApi = {
  overview: () => apiRequest('/billing'),
  createInvoice: (plan, months, devices) => apiRequest('/billing/invoices', 'POST', { plan, months, devices }),
  getInvoice: (id) => apiRequest(`/billing/invoices/${id}`),
  cancelInvoice: (id) => apiRequest(`/billing/invoices/${id}/cancel`, 'POST'),
  simulatePay: (id) => apiRequest(`/billing/invoices/${id}/simulate-pay`, 'POST'),
  platformInvoices: (query = '') => apiRequest(`/platform/invoices${query ? `?${query}` : ''}`)
};

// GPS reports
export const gpsReportApi = {
  get: (params) => apiRequest(`/reports/gps?${params}`),
  // Downloads the CSV export (needs the auth header, so it cannot be a plain link)
  downloadCsv: async (params, filename, lang) => {
    const token = localStorage.getItem('fleetnova_token');
    const res = await fetch(`${BASE_URL}/reports/gps.csv?${params}${lang ? `&lang=${lang}` : ''}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...actAsHeader() } });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error(json.message || `Request failed with status ${res.status}`);
    }
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
};

// Email / SMS alert delivery (organization admin)
export const deliveryApi = {
  config: () => apiRequest('/delivery/config'),
  log: (limit = 10) => apiRequest(`/delivery/log?limit=${limit}`),
  test: (channel) => apiRequest('/delivery/test', 'POST', { channel })
};

export const geofenceApi = {
  getAll: () => apiRequest('/geofences'),
  create: (data) => apiRequest('/geofences', 'POST', data),
  update: (id, data) => apiRequest(`/geofences/${id}`, 'PUT', data),
  delete: (id) => apiRequest(`/geofences/${id}`, 'DELETE')
};

export const trackingApi = {
  live: () => apiRequest('/tracking/live'),
  history: (params) => apiRequest(`/tracking/history?${params}`)
};

// Organization (tenant) API
export const organizationApi = {
  get: () => apiRequest('/organization'),
  update: (data) => apiRequest('/organization', 'PUT', data),
  sendTestReport: () => apiRequest('/organization/report/test', 'POST')
};

// Platform administration API (super admin only)
export const platformApi = {
  listOrganizations: () => apiRequest('/platform/organizations'),
  createOrganization: (data) => apiRequest('/platform/organizations', 'POST', data),
  updateOrganization: (id, data) => apiRequest(`/platform/organizations/${id}`, 'PUT', data),
  listUsers: (orgId) => apiRequest(`/platform/organizations/${orgId}/users`),
  createUser: (orgId, data) => apiRequest(`/platform/organizations/${orgId}/users`, 'POST', data),
  updateUser: (orgId, userId, data) => apiRequest(`/platform/organizations/${orgId}/users/${userId}`, 'PUT', data),
  deleteOrganization: (id, confirmName) => apiRequest(`/platform/organizations/${id}`, 'DELETE', { confirmName }),
  listAdmins: () => apiRequest('/platform/admins'),
  createAdmin: (data) => apiRequest('/platform/admins', 'POST', data),
  updateAdmin: (id, data) => apiRequest(`/platform/admins/${id}`, 'PUT', data),
  auditLog: (orgId) => apiRequest(`/platform/audit?limit=200${orgId ? `&orgId=${orgId}` : ''}`)
};

// Public (unauthenticated) API used for per-organization login pages
export const publicApi = {
  getOrganization: (slug) => apiRequest(`/public/organizations/${encodeURIComponent(slug)}`),
  // what the consignee's link shows (no sign-in)
  track: (token) => apiRequest(`/public/track/${encodeURIComponent(token)}`)
};

// Vehicles API
export const vehicleApi = {
  getAll: (params = '') => apiRequest(`/vehicles${params ? `?${params}` : ''}`),
  getById: (id) => apiRequest(`/vehicles/${id}`),
  create: (data) => apiRequest('/vehicles', 'POST', data),
  update: (id, data) => apiRequest(`/vehicles/${id}`, 'PUT', data),
  delete: (id) => apiRequest(`/vehicles/${id}`, 'DELETE')
};

// Drivers API
export const driverApi = {
  getAll: (params = '') => apiRequest(`/drivers${params ? `?${params}` : ''}`),
  getById: (id) => apiRequest(`/drivers/${id}`),
  create: (data) => apiRequest('/drivers', 'POST', data),
  update: (id, data) => apiRequest(`/drivers/${id}`, 'PUT', data),
  delete: (id) => apiRequest(`/drivers/${id}`, 'DELETE'),
  assignVehicle: (id, vehicleId) => apiRequest(`/drivers/${id}/assign-vehicle`, 'PUT', { vehicleId })
};

// Trips API
export const tripApi = {
  getAll: (params = '') => apiRequest(`/trips${params ? `?${params}` : ''}`),
  getById: (id) => apiRequest(`/trips/${id}`),
  create: (data) => apiRequest('/trips', 'POST', data),
  update: (id, data) => apiRequest(`/trips/${id}`, 'PUT', data),
  start: (id) => apiRequest(`/trips/${id}/start`, 'PUT'),
  complete: (id, data) => apiRequest(`/trips/${id}/complete`, 'PUT', data),
  cancel: (id) => apiRequest(`/trips/${id}/cancel`, 'PUT'),
  delete: (id) => apiRequest(`/trips/${id}`, 'DELETE'),
  // weighbridge: stage is empty | loaded | unloaded
  setWeighing: (id, stage, data) => apiRequest(`/trips/${id}/weighing/${stage}`, 'PUT', data),
  clearWeighing: (id, stage) => apiRequest(`/trips/${id}/weighing/${stage}`, 'DELETE'),
  // link for the consignee
  createTrackingLink: (id, data = {}) => apiRequest(`/trips/${id}/tracking`, 'POST', data),
  revokeTrackingLink: (id) => apiRequest(`/trips/${id}/tracking`, 'DELETE'),
  sendTrackingLink: (id, channels) => apiRequest(`/trips/${id}/tracking/send`, 'POST', { channels })
};

// Fuel API
export const fuelApi = {
  getAll: (params = '') => apiRequest(`/fuel${params ? `?${params}` : ''}`),
  create: (data) => apiRequest('/fuel', 'POST', data),
  update: (id, data) => apiRequest(`/fuel/${id}`, 'PUT', data),
  delete: (id) => apiRequest(`/fuel/${id}`, 'DELETE')
};

// Maintenance API
export const maintenanceApi = {
  getAll: (params = '') => apiRequest(`/maintenance${params ? `?${params}` : ''}`),
  create: (data) => apiRequest('/maintenance', 'POST', data),
  update: (id, data) => apiRequest(`/maintenance/${id}`, 'PUT', data),
  delete: (id) => apiRequest(`/maintenance/${id}`, 'DELETE')
};

// Expenses API
export const expenseApi = {
  getAll: (params = '') => apiRequest(`/expenses${params ? `?${params}` : ''}`),
  create: (data) => apiRequest('/expenses', 'POST', data),
  update: (id, data) => apiRequest(`/expenses/${id}`, 'PUT', data),
  delete: (id) => apiRequest(`/expenses/${id}`, 'DELETE')
};

// Notifications API
export const notificationApi = {
  getAll: () => apiRequest('/notifications'),
  markAsRead: (id) => apiRequest(`/notifications/${id}/read`, 'PUT'),
  markAllAsRead: () => apiRequest('/notifications/read-all', 'PUT')
};

// Dashboard & Analytics API
export const dashboardApi = {
  getData: () => apiRequest('/dashboard')
};

// FleetAI API
export const aiApi = {
  chat: (message, lang) => apiRequest('/ai/chat', 'POST', { message, lang })
};

// The driver's own phone screen
export const driverAppApi = {
  home: () => apiRequest('/driver-app/home'),
  location: (points) => apiRequest('/driver-app/location', 'POST', { points }),
  sos: (data) => apiRequest('/driver-app/sos', 'POST', data),
  cancelSos: (id) => apiRequest('/driver-app/sos/cancel', 'POST', { id })
};
