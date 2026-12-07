import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  BookOpenCheck,
  Loader2,
  LogOut,
  Settings,
  User as UserIcon,
  X,
} from 'lucide-react';
import { ApiError, api, setUnauthorizedHandler } from './api';
import { AuthPage } from './components/AuthPage';
import { Dashboard } from './components/Dashboard';
import { RubricModal } from './components/RubricModal';
import { SettingsModal } from './components/SettingsModal';
import { StepCalibrate } from './components/StepCalibrate';
import { StepPrompt } from './components/StepPrompt';
import { StepResults } from './components/StepResults';
import { StepUpload } from './components/StepUpload';
import { Stepper, type WorkflowStep } from './components/Stepper';
import { ThemeToggle, useTheme } from './components/ThemeToggle';
import type { GradingTask, RubricSpec, SamplePrompt, User, UserSettings } from './types';

const STAGE_RANK: Record<string, number> = {
  prompt: 0,
  upload: 1,
  calibrate: 2,
  ai_grading: 3,
  completed: 4,
};

function inferStepFromTask(task: GradingTask): WorkflowStep {
  const count = task.stats?.total_count || 0;
  const humanCount = task.stats?.human_count || 0;
  if (
    task.stage === 'ai_grading' ||
    task.stage === 'completed' ||
    task.ai_job_status === 'completed' ||
    task.ai_job_status === 'partial_failed' ||
    task.is_batch_running ||
    (count > 0 && humanCount > 0 && task.stats.ai_count > 0)
  ) {
    return 'results';
  }
  if (count > 0 && (task.stage === 'calibrate' || humanCount > 0)) {
    return 'calibrate';
  }
  if (task.stage === 'upload' || count > 0) {
    return 'upload';
  }
  return 'prompt';
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [lanUrls, setLanUrls] = useState<string[]>([]);

  const [rubric, setRubric] = useState<RubricSpec | null>(null);
  const [samples, setSamples] = useState<SamplePrompt[]>([]);

  const [tasks, setTasks] = useState<GradingTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);

  const [view, setView] = useState<'dashboard' | 'new_task' | 'task'>('dashboard');
  const [activeTask, setActiveTask] = useState<GradingTask | null>(null);
  const [step, setStep] = useState<WorkflowStep>('prompt');

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rubricOpen, setRubricOpen] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [sessionExpiredMsg, setSessionExpiredMsg] = useState('');

  const loadHealthAndRubric = useCallback(async () => {
    try {
      const h = await api.health();
      const proto = window.location.protocol;
      const portPart = window.location.port ? `:${window.location.port}` : h.port ? `:${h.port}` : '';
      const urls = (h.lan_ips || []).map((ip) => `${proto}//${ip}${portPart}`);
      setLanUrls(urls);
    } catch {
      // ignore
    }
    try {
      const r = await api.getRubric();
      setRubric(r.rubric);
      setSamples(r.samples || []);
    } catch {
      // ignore
    }
  }, []);

  const loadUserContext = useCallback(async () => {
    setTasksLoading(true);
    try {
      const [sRes, tRes] = await Promise.all([api.getSettings(), api.listTasks()]);
      setSettings(sRes);
      setTasks(tRes.tasks);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        setGlobalError(err instanceof Error ? err.message : '加载用户数据失败');
      }
    } finally {
      setTasksLoading(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setSettings(null);
      setTasks([]);
      setActiveTask(null);
      setView('dashboard');
      setSettingsOpen(false);
      setRubricOpen(false);
      setGlobalError('');
      setSessionExpiredMsg('登录已过期，请重新登录');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    void loadHealthAndRubric();
    api
      .me()
      .then((res) => {
        setUser(res.user);
        return loadUserContext();
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setAuthChecked(true));
  }, [loadHealthAndRubric, loadUserContext]);

  const handleLoginSuccess = async (loggedInUser: User) => {
    setSessionExpiredMsg('');
    setGlobalError('');
    setUser(loggedInUser);
    setView('dashboard');
    setActiveTask(null);
    await loadUserContext();
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      setSessionExpiredMsg('');
      setGlobalError('');
      setUser(null);
      setSettings(null);
      setTasks([]);
      setActiveTask(null);
      setView('dashboard');
    }
  };

  const refreshTasks = async () => {
    try {
      const res = await api.listTasks();
      setTasks(res.tasks);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        setGlobalError(err instanceof Error ? err.message : '刷新任务列表失败');
      }
    }
  };

  const handleOpenTask = async (taskId: string) => {
    setGlobalError('');
    try {
      const res = await api.getTask(taskId);
      setActiveTask(res.task);
      setStep(inferStepFromTask(res.task));
      setView('task');
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        setGlobalError(err instanceof Error ? err.message : '打开任务失败');
      }
    }
  };

  const handleBackToDashboard = async () => {
    setGlobalError('');
    setView('dashboard');
    setActiveTask(null);
    await refreshTasks();
  };

  const handleTaskUpdated = useCallback((updated: GradingTask) => {
    setActiveTask(updated);
    setTasks((prev) => prev.map((t) => (t.id === updated.id ? { ...updated } : t)));
  }, []);

  const handleSaveNewTask = async (values: {
    title: string;
    prompt_text: string;
    rubric_notes: string;
    word_count_min: number;
    word_count_max: number;
  }) => {
    const res = await api.createTask(values);
    setActiveTask(res.task);
    setStep('upload');
    setView('task');
    await refreshTasks();
  };

  const handleUpdateExistingPrompt = async (values: {
    title: string;
    prompt_text: string;
    rubric_notes: string;
    word_count_min: number;
    word_count_max: number;
  }) => {
    if (!activeTask) return;
    const res = await api.updateTask(activeTask.id, values);
    handleTaskUpdated(res.task);
    setStep('upload');
  };

  const handleStepSelect = async (nextStep: WorkflowStep) => {
    setStep(nextStep);
    if (activeTask) {
      const mappedStage =
        nextStep === 'results'
          ? activeTask.ai_job_status === 'completed'
            ? 'completed'
            : 'ai_grading'
          : nextStep;
      const currentRank = STAGE_RANK[activeTask.stage] ?? 0;
      const nextRank = STAGE_RANK[mappedStage] ?? 0;
      // Only advance persisted stage forward; never downgrade when viewing earlier steps
      if (nextRank > currentRank && nextStep !== 'results') {
        try {
          const res = await api.updateTask(activeTask.id, { stage: mappedStage });
          handleTaskUpdated(res.task);
        } catch {
          // non-blocking
        }
      }
    }
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-neutral-900 text-slate-500 dark:text-neutral-400 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-600 dark:text-indigo-400" />
        正在初始化平台...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {sessionExpiredMsg && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-full max-w-md px-4">
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/90 border border-rose-200 dark:border-rose-800 px-4 py-3 text-sm text-rose-800 dark:text-rose-200 shadow-lg flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{sessionExpiredMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setSessionExpiredMsg('')}
                className="p-1 rounded-lg text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition cursor-pointer shrink-0"
                aria-label="关闭提示"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
        <AuthPage onSuccess={handleLoginSuccess} lanUrls={lanUrls} theme={theme} onToggleTheme={toggleTheme} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 flex flex-col transition-colors duration-200">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white dark:bg-neutral-800 border-b border-slate-200 dark:border-neutral-700 transition-colors duration-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {view !== 'dashboard' && (
              <button
                type="button"
                onClick={handleBackToDashboard}
                className="p-2 rounded-xl border border-slate-200 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-700 text-slate-600 dark:text-neutral-300 transition cursor-pointer"
                title="返回任务列表"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleBackToDashboard}
              className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white shrink-0">
                <BookOpenCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-neutral-100 truncate">
                  {view === 'task' && activeTask
                    ? activeTask.title
                    : view === 'new_task'
                    ? '新建英语作文批改任务'
                    : '上海高考英语作文智能批改平台'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-neutral-400 hidden sm:block truncate">
                  {settings?.model
                    ? `模型：${settings.model} · 接口：${settings.base_url}`
                    : '上海高考 25 分制评分标准'}
                </div>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle theme={theme} onToggle={toggleTheme} />

            <button
              type="button"
              onClick={() => setRubricOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-700 text-xs font-medium text-slate-700 dark:text-neutral-200 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              评分标准
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                settings?.has_api_key
                  ? 'border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-slate-50 dark:hover:bg-neutral-700 text-slate-700 dark:text-neutral-200'
                  : 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>模型配置</span>
              {!settings?.has_api_key && (
                <span className="w-2 h-2 rounded-full bg-amber-500" title="尚未配置 API Key" />
              )}
            </button>

            <div className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-neutral-700 text-slate-700 dark:text-neutral-200 text-xs font-medium">
              <UserIcon className="w-3.5 h-3.5 text-slate-500 dark:text-neutral-400" />
              <span>{user.display_name}</span>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-xl border border-slate-200 dark:border-neutral-700 hover:bg-rose-50 dark:hover:bg-rose-950/60 hover:border-rose-200 dark:hover:border-rose-800 hover:text-rose-700 dark:hover:text-rose-300 text-slate-600 dark:text-neutral-300 transition cursor-pointer"
              title="退出登录"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {globalError && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4">
            <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-4 py-3 text-sm text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{globalError}</span>
              </div>
              <button
                type="button"
                onClick={() => setGlobalError('')}
                className="p-1 rounded-lg text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition cursor-pointer shrink-0"
                aria-label="关闭错误提示"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
        {view === 'dashboard' && (
          <Dashboard
            tasks={tasks}
            loading={tasksLoading}
            lanUrls={lanUrls}
            hasApiKey={Boolean(settings?.has_api_key)}
            onCreateNew={() => setView('new_task')}
            onOpenTask={handleOpenTask}
            onOpenSettings={() => setSettingsOpen(true)}
            onRefresh={refreshTasks}
          />
        )}

        {view === 'new_task' && (
          <>
            <Stepper
              currentStep="prompt"
              essayCount={0}
              humanCount={0}
              onSelectStep={() => {}}
            />
            <StepPrompt
              isNew={true}
              samples={samples}
              onSave={handleSaveNewTask}
              onOpenRubric={() => setRubricOpen(true)}
            />
          </>
        )}

        {view === 'task' && activeTask && (
          <>
            <Stepper
              currentStep={step}
              essayCount={activeTask.stats.total_count}
              humanCount={activeTask.stats.human_count}
              onSelectStep={handleStepSelect}
            />

            {step === 'prompt' && (
              <StepPrompt
                isNew={false}
                samples={samples}
                initialValues={{
                  title: activeTask.title,
                  prompt_text: activeTask.prompt_text,
                  rubric_notes: activeTask.rubric_notes,
                  word_count_min: activeTask.word_count_min,
                  word_count_max: activeTask.word_count_max,
                }}
                onSave={handleUpdateExistingPrompt}
                onOpenRubric={() => setRubricOpen(true)}
              />
            )}

            {step === 'upload' && (
              <StepUpload
                task={activeTask}
                onTaskUpdated={handleTaskUpdated}
                onNextStep={() => void handleStepSelect('calibrate')}
              />
            )}

            {step === 'calibrate' && (
              <StepCalibrate
                task={activeTask}
                hasApiKey={Boolean(settings?.has_api_key)}
                onTaskUpdated={handleTaskUpdated}
                onOpenRubric={() => setRubricOpen(true)}
                onOpenSettings={() => setSettingsOpen(true)}
                onEnterResults={() => setStep('results')}
              />
            )}

            {step === 'results' && (
              <StepResults
                task={activeTask}
                hasApiKey={Boolean(settings?.has_api_key)}
                onTaskUpdated={handleTaskUpdated}
                onOpenSettings={() => setSettingsOpen(true)}
                onBackToCalibrate={() => setStep('calibrate')}
              />
            )}
          </>
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(updated) => setSettings(updated)}
      />
      <RubricModal
        open={rubricOpen}
        onClose={() => setRubricOpen(false)}
        rubric={rubric}
      />
    </div>
  );
}

export default App;
