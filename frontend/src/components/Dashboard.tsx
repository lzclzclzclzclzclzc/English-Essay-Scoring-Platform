import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  FolderPlus,
  Loader2,
  Sparkles,
  Trash2,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { GradingTask } from '../types';

interface DashboardProps {
  tasks: GradingTask[];
  loading: boolean;
  lanUrls: string[];
  hasApiKey: boolean;
  onCreateNew: () => void;
  onOpenTask: (taskId: string) => void;
  onOpenSettings: () => void;
  onRefresh: () => Promise<void>;
}

const STAGE_LABEL: Record<string, { text: string; cls: string }> = {
  prompt: { text: '1. 编写题目', cls: 'bg-slate-100 text-slate-700 dark:bg-neutral-700 dark:text-neutral-200' },
  upload: { text: '2. 上传作文', cls: 'bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800' },
  calibrate: { text: '3. 人工校准', cls: 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800' },
  ai_grading: { text: '4. AI 并行批改中', cls: 'bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800' },
  completed: { text: '批改完成', cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800' },
};

export const Dashboard: React.FC<DashboardProps> = ({
  tasks,
  loading,
  lanUrls,
  hasApiKey,
  onCreateNew,
  onOpenTask,
  onOpenSettings,
  onRefresh,
}) => {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');

  const handleDelete = async (e: React.MouseEvent, taskId: string, title: string) => {
    e.stopPropagation();
    if (!window.confirm(`确定要删除批改任务“${title}”及其所有作文图片和评分记录吗？此操作不可撤销。`)) {
      return;
    }
    setDeleteError('');
    setDeletingId(taskId);
    try {
      await api.deleteTask(taskId);
      await onRefresh();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除任务失败');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Top Info & LAN Banner */}
      <div className="grid md:grid-cols-3 gap-4">
        <div className="md:col-span-2 bg-gradient-to-r from-indigo-600 to-blue-600 rounded-2xl p-6 text-white shadow-lg shadow-indigo-600/15 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-xl sm:text-2xl font-bold">英语作文批改工作台</h1>
            <p className="text-indigo-100 text-sm leading-relaxed">
              流程：输入作文题 → 批量上传手写作文照片 → 人工随机批改至少 1 篇定标尺 → DeepSeek-V4.1-Flash 并行批量批改与导出。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onCreateNew}
              className="px-5 py-2.5 rounded-xl bg-white text-indigo-700 hover:bg-indigo-50 font-semibold text-sm inline-flex items-center gap-2 shadow-sm transition cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              新建批改任务
            </button>
            {!hasApiKey && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-4 py-2.5 rounded-xl bg-amber-400/20 border border-amber-200/50 text-white hover:bg-amber-400/30 text-sm font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-200" />
                尚未配置 API Key（点击前往配置）
              </button>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-semibold text-sm">
            <Wifi className="w-4 h-4" />
            局域网共享访问地址
          </div>
          {lanUrls.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-neutral-400">同一 Wi-Fi / 局域网下的电脑、iPad 或手机可直接打开或拍照上传：</p>
              <div className="space-y-1">
                {lanUrls.map((url) => (
                  <div
                    key={url}
                    className="font-mono text-xs bg-slate-100 dark:bg-neutral-900 text-slate-800 dark:text-neutral-200 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 break-all"
                  >
                    {url}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-neutral-400">服务已绑定 0.0.0.0，可通过本机局域网 IP 端口访问。</p>
          )}
        </div>
      </div>

      {/* Task List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-800 dark:text-neutral-100">我的批改任务 ({tasks.length})</h2>
        </div>

        {deleteError && (
          <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-4 py-3 text-sm text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{deleteError}</span>
            </div>
            <button
              type="button"
              onClick={() => setDeleteError('')}
              className="p-1 rounded-lg text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition cursor-pointer shrink-0"
              aria-label="关闭错误提示"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 p-12 flex items-center justify-center gap-2 text-slate-500 dark:text-neutral-400">
            <Loader2 className="w-5 h-5 animate-spin" />
            加载任务列表中...
          </div>
        ) : tasks.length === 0 ? (
          <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-dashed border-slate-300 dark:border-neutral-600 p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
              <FileText className="w-6 h-6" />
            </div>
            <div className="text-slate-800 dark:text-neutral-100 font-semibold">还没有批改任务</div>
            <p className="text-sm text-slate-500 dark:text-neutral-400 max-w-md mx-auto">
              点击上方“新建批改任务”，录入英语作文题目并上传学生手写照片，即可体验上海高考评分标准驱动的人机协同批改。
            </p>
            <button
              type="button"
              onClick={onCreateNew}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              创建第一个批改任务
            </button>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {tasks.map((task) => {
              const stats = task.stats;
              const isRunning = Boolean(task.is_batch_running || task.ai_job_status === 'running');
              const derivedStage = isRunning
                ? 'ai_grading'
                : task.ai_job_status === 'completed' ||
                  (stats.total_count > 0 && stats.graded_count === stats.total_count)
                ? 'completed'
                : stats.ai_count > 0
                ? 'ai_grading'
                : stats.human_count > 0 || task.stage === 'calibrate'
                ? 'calibrate'
                : stats.total_count > 0 || task.stage === 'upload'
                ? 'upload'
                : 'prompt';
              const badge =
                !isRunning && stats.failed_count > 0
                  ? {
                      text: `有${stats.failed_count}篇批改失败`,
                      cls: 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
                    }
                  : STAGE_LABEL[derivedStage] || STAGE_LABEL.prompt;
              return (
                <div
                  key={task.id}
                  onClick={() => onOpenTask(task.id)}
                  className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 hover:border-indigo-300 dark:hover:border-indigo-500 hover:shadow-md transition p-5 flex flex-col justify-between gap-4 cursor-pointer group"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${badge.cls}`}>
                        {badge.text}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleDelete(e, task.id, task.title)}
                        disabled={deletingId === task.id}
                        className="p-1.5 rounded-lg text-slate-400 dark:text-neutral-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 opacity-70 group-hover:opacity-100 transition"
                        title="删除任务"
                      >
                        {deletingId === task.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    <h3 className="font-bold text-slate-900 dark:text-neutral-100 line-clamp-1 group-hover:text-indigo-700 dark:group-hover:text-indigo-400 transition">
                      {task.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-neutral-400 line-clamp-2 leading-relaxed">
                      {task.prompt_text}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-neutral-700 space-y-2">
                    <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-neutral-900/70 rounded-xl p-2">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-neutral-400">总篇数</div>
                        <div className="text-sm font-bold text-slate-900 dark:text-neutral-100 flex items-center justify-center gap-1">
                          <Users className="w-3.5 h-3.5 text-slate-400 dark:text-neutral-500" />
                          {stats.total_count}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-neutral-400">人工标杆</div>
                        <div className="text-sm font-bold text-amber-600 dark:text-amber-400">{stats.human_count}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-neutral-400">均分 /25</div>
                        <div className="text-sm font-bold text-indigo-600 dark:text-indigo-400">
                          {stats.avg_score !== null ? stats.avg_score : '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-neutral-500">
                      <span className="inline-flex items-center gap-1">
                        {stats.graded_count === stats.total_count && stats.total_count > 0 ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        已批 {stats.graded_count}/{stats.total_count} 篇
                      </span>
                      <span>{new Date(task.updated_at).toLocaleDateString('zh-CN')}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
