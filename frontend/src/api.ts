import type { BalanceResponse, Essay, GradingTask, RubricSpec, SamplePrompt, User, UserSettings } from './types';

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      unauthorizedHandler?.();
    }
    let message = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data?.detail === 'string') {
        message = data.detail;
      } else if (Array.isArray(data?.detail)) {
        message = data.detail.map((d: { msg?: string }) => d.msg || '').filter(Boolean).join('; ') || message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new ApiError(res.status, message);
  }

  return (await res.json()) as T;
}

export const api = {
  health: () => request<{ ok: boolean; lan_ips: string[]; port: number }>('/api/health'),

  // Auth
  me: () => request<{ user: User }>('/api/auth/me'),
  login: (username: string, password: string) =>
    request<{ user: User; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (username: string, password: string, display_name?: string) =>
    request<{ user: User; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, display_name }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Settings
  getSettings: () => request<UserSettings>('/api/settings'),
  updateSettings: (payload: {
    base_url: string;
    api_key?: string;
    clear_api_key?: boolean;
    model: string;
    concurrency: number;
    request_timeout: number;
    reasoning_effort: string;
    available_reasoning_efforts?: string[];
  }) =>
    request<UserSettings & { ok: boolean }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testConnection: (payload: { base_url?: string; api_key?: string; model?: string }) =>
    request<{
      ok: boolean;
      message: string;
      model?: string;
      supported_reasoning_efforts?: string[];
    }>('/api/settings/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBalance: (payload: { base_url?: string; api_key?: string } = {}) =>
    request<BalanceResponse>('/api/settings/balance', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Rubric & Tasks
  getRubric: () => request<{ rubric: RubricSpec; samples: SamplePrompt[] }>('/api/rubric'),
  listTasks: () => request<{ tasks: GradingTask[] }>('/api/tasks'),
  createTask: (payload: {
    title: string;
    prompt_text: string;
    rubric_notes: string;
    word_count_min: number;
    word_count_max: number;
  }) =>
    request<{ task: GradingTask }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getTask: (taskId: string) => request<{ task: GradingTask }>(`/api/tasks/${taskId}`),
  updateTask: (
    taskId: string,
    payload: Partial<{
      title: string;
      prompt_text: string;
      rubric_notes: string;
      word_count_min: number;
      word_count_max: number;
      stage: string;
    }>
  ) =>
    request<{ task: GradingTask }>(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteTask: (taskId: string) => request<{ ok: boolean }>(`/api/tasks/${taskId}`, { method: 'DELETE' }),

  // Essays
  uploadEssays: (taskId: string, files: File[]) => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    return request<{ uploaded: Essay[]; task: GradingTask }>(`/api/tasks/${taskId}/essays`, {
      method: 'POST',
      body: form,
    });
  },
  rotateEssay: (taskId: string, essayId: string, angle_cw = 90) =>
    request<{ essay: Essay }>(`/api/tasks/${taskId}/essays/${essayId}/rotate`, {
      method: 'POST',
      body: JSON.stringify({ angle_cw }),
    }),
  deleteEssay: (taskId: string, essayId: string) =>
    request<{ ok: boolean }>(`/api/tasks/${taskId}/essays/${essayId}`, { method: 'DELETE' }),
  pickRandomUngraded: (taskId: string, excludeId?: string) => {
    const q = excludeId ? `?exclude_id=${encodeURIComponent(excludeId)}` : '';
    return request<{ essay: Essay | null; remaining_pending: number }>(
      `/api/tasks/${taskId}/random-ungraded${q}`
    );
  },
  submitHumanGrade: (
    taskId: string,
    essayId: string,
    payload: {
      total_score: number;
      content_score: number | null;
      language_score: number | null;
      organization_score: number | null;
      comment: string;
      transcription?: string;
    }
  ) =>
    request<{ task: GradingTask }>(`/api/tasks/${taskId}/essays/${essayId}/human-grade`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchEssay: (
    taskId: string,
    essayId: string,
    payload: Partial<{
      student_label: string;
      total_score: number;
      content_score: number | null;
      language_score: number | null;
      organization_score: number | null;
      comment: string;
    }>
  ) =>
    request<{ task: GradingTask }>(`/api/tasks/${taskId}/essays/${essayId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  startAiGrading: (
    taskId: string,
    payload: { regrade_all_ai?: boolean; essay_ids?: string[] } = {}
  ) =>
    request<{ started: boolean; remaining_count?: number; message?: string; task: GradingTask }>(
      `/api/tasks/${taskId}/start-ai-grading`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  exportCsvUrl: (taskId: string) => `/api/tasks/${taskId}/export`,
};

export { ApiError };
