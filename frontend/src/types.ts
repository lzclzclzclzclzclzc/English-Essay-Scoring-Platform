export interface User {
  id: string;
  username: string;
  display_name: string;
  created_at: string;
}

export interface BalanceInfo {
  currency: string;
  total_balance: string;
  granted_balance: string;
  topped_up_balance: string;
}

export interface BalanceResponse {
  ok: boolean;
  supported: boolean;
  is_available?: boolean;
  balances: BalanceInfo[];
  message: string;
}

export interface UserSettings {
  base_url: string;
  has_api_key: boolean;
  masked_api_key: string;
  model: string;
  concurrency: number;
  request_timeout: number;
  reasoning_effort: string;
  available_reasoning_efforts: string[];
  updated_at: string;
  defaults: {
    base_url: string;
    model: string;
    model_label: string;
    concurrency: number;
    max_concurrency: number;
    request_timeout: number;
    reasoning_effort: string;
  };
}

export type EssayStatus =
  | 'pending'
  | 'human_graded'
  | 'ai_queued'
  | 'ai_grading'
  | 'ai_graded'
  | 'failed';

export type TaskStage = 'prompt' | 'upload' | 'calibrate' | 'ai_grading' | 'completed';

export interface Essay {
  id: string;
  task_id: string;
  student_label: string;
  original_filename: string;
  image_url: string;
  thumb_url?: string;
  mime_type: string;
  width: number;
  height: number;
  rotation_deg: number;
  status: EssayStatus;
  grader_type: '' | 'human' | 'ai' | 'ai_edited';
  content_score: number | null;
  language_score: number | null;
  organization_score: number | null;
  total_score: number | null;
  band: string;
  comment: string;
  strengths: string[];
  improvements: string[];
  transcription: string;
  word_count_estimate: number | null;
  calibration_comparison: string;
  error_message: string;
  graded_at: string | null;
  created_at: string;
}

export interface TaskStats {
  total_count: number;
  pending_count: number;
  human_count: number;
  ai_count: number;
  queued_count: number;
  grading_count: number;
  failed_count: number;
  graded_count: number;
  avg_score: number | null;
  max_score: number | null;
  min_score: number | null;
  avg_content: number | null;
  avg_language: number | null;
  avg_organization: number | null;
  band_distribution: Record<'A' | 'B' | 'C' | 'D' | 'E', number>;
}

export interface GradingTask {
  id: string;
  user_id: string;
  title: string;
  prompt_text: string;
  rubric_notes: string;
  word_count_min: number;
  word_count_max: number;
  stage: TaskStage;
  ai_job_status: 'idle' | 'running' | 'completed' | 'partial_failed';
  ai_job_error: string;
  created_at: string;
  updated_at: string;
  stats: TaskStats;
  essays?: Essay[];
  is_batch_running?: boolean;
}

export interface RubricBand {
  band: string;
  range: string;
  desc: string;
}

export interface RubricDimension {
  key: string;
  name: string;
  max_score: number;
  focus: string;
  bands: RubricBand[];
}

export interface RubricSpec {
  title: string;
  total_max: number;
  dimensions: RubricDimension[];
  rules: string[];
}

export interface SamplePrompt {
  title: string;
  prompt_text: string;
  rubric_notes: string;
  word_count_min: number;
  word_count_max: number;
}
