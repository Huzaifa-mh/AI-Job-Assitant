import axios from 'axios';

const API = axios.create({ baseURL: 'http://localhost:5000/api' });

// Attach JWT token to every request automatically
API.interceptors.request.use(config => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Handle 401 globally — auto logout if token expired
API.interceptors.response.use(
  response => response,
  error => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

// ── Auth ──────────────────────────────────────────────
export const authAPI = {
  register: (data) => API.post('/auth/register', data),
  login:    (data) => API.post('/auth/login',    data),
};

// ── User ──────────────────────────────────────────────
export const userAPI = {
  getProfile:    ()     => API.get('/users/profile'),
  updateProfile: (data) => API.put('/users/profile', data),
};

// ── Resume ────────────────────────────────────────────
export const resumeAPI = {
  upload:    (formData) => API.post('/resume/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  getStatus: (id) => API.get(`/resume/status/${id}`),
  getMine:   ()   => API.get('/resume/my'),
  getAll:    ()   => API.get('/resume'),
  getDetail: (id) => API.get(`/resume/${id}`),
  getFileBlob: (id) => API.get(`/resume/${id}/file`, { responseType: 'blob' }),
  activate:  (id) => API.patch(`/resume/${id}/activate`),
  addSkill:  (id, skill) => API.patch(`/resume/${id}/skills`, { skill }),
  remove:    (id) => API.delete(`/resume/${id}`),
  tailor:    (data) => API.post('/resume/tailor', data, { timeout: 60000 }),
};

// ── Jobs ─────────────────────────────────────────────
export const jobsAPI = {
  fetch:   (data)   => API.post('/jobs/fetch', data),
  getAll:  (params) => API.get('/jobs',        { params }),
  getById: (id)     => API.get(`/jobs/${id}`),
  clear:   ()       => API.delete('/jobs/clear'),
  getSkillTrends: () => API.get('/jobs/skills-trending'),
};

// ── Matching ──────────────────────────────────────────
export const matchAPI = {
  matchJob:   (data) => API.post('/match/job',  data),
  matchAll:   (data) => API.post('/match/all',  data),
  getResults: ()     => API.get('/match/results'),
  getTop:     ()     => API.get('/match/top'),
};

// ── Apply Assistant ───────────────────────────────────
export const applyAPI = {
  scan:      (data) => API.post('/apply/scan',       data),
  mapFields: (data) => API.post('/apply/map-fields', data),
  fill:      (data) => API.post('/apply/fill',       data, { timeout: 660000 }),
};

// ── Proposals ─────────────────────────────────────────
export const proposalAPI = {
  generate:        (data) => API.post('/proposals/generate', data, { timeout: 60000 }),
  save:            (data) => API.post('/proposals',          data),
  getMyProposals:  ()     => API.get('/proposals'),
  updateStatus:    (id, status) => API.patch(`/proposals/${id}/status`, { status }),
  remove:          (id)   => API.delete(`/proposals/${id}`),
};

// ── Athena (AI Career Assistant) ──────────────────────
export const athenaAPI = {
  chat: (data) => API.post('/athena/chat', data, { timeout: 60000 }),
};

// ── WhatsApp Job Automation ────────────────────────────
export const whatsappAPI = {
  getStatus:   () => API.get('/whatsapp/status'),
  getQrCode:   () => API.get('/whatsapp/qr'),
  getChannels: () => API.get('/whatsapp/channels'),
  getJobs:     () => API.get('/whatsapp/jobs'),
  matchJob:    (id) => API.post(`/whatsapp/jobs/${id}/match`),
  disconnect:  () => API.post('/whatsapp/disconnect'),
};

// ── Email Intelligence & AI Outreach ──────────────────
export const emailAPI = {
  getStatus:      ()     => API.get('/email/status'),
  getAuthUrl:     ()     => API.get('/email/auth'),
  disconnect:     ()     => API.delete('/email/disconnect'),
  list:           ()     => API.get('/email/list'),
  fetchJobEmails: ()     => API.get('/email/fetch-job-emails', { timeout: 60000 }),
  generateDraft:  (data) => API.post('/email/generate-draft',  data, { timeout: 60000 }),
  createDraft:    (data) => API.post('/email/create-draft',    data, { timeout: 60000 }),
  send:           (data) => API.post('/email/send',            data, { timeout: 60000 }),
  sendReply:      (data) => API.post('/email/send-reply',      data, { timeout: 60000 }),
  sendApplication: (data) => API.post('/email/send-application', data, { timeout: 60000 }),
};

// ── Notifications ──────────────────────────────────────
export const notificationAPI = {
  list:        ()   => API.get('/notifications'),
  markRead:    (id) => API.patch(`/notifications/${id}/read`),
  markAllRead: ()   => API.patch('/notifications/read-all'),
};