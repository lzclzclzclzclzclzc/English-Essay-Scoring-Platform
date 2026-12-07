import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import { BAND_META } from '../rubricData';
import type { Essay, GradingTask } from '../types';
import { ImageViewer } from './ImageViewer';
import { NumberInput } from './NumberInput';

interface StepResultsProps {
  task: GradingTask;
  hasApiKey: boolean;
  onTaskUpdated: (task: GradingTask) => void;
  onOpenSettings: () => void;
  onBackToCalibrate: () => void;
}

export const StepResults: React.FC<StepResultsProps> = ({
  task,
  hasApiKey,
  onTaskUpdated,
  onOpenSettings,
  onBackToCalibrate,
}) => {
  const essays = task.essays || [];
  const stats = task.stats;
  const isRunning = Boolean(task.is_batch_running || task.ai_job_status === 'running');

  const [filter, setFilter] = useState<'all' | 'ai' | 'human' | 'failed' | 'pending'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'score_desc' | 'score_asc'>('default');
  const [activeEssayId, setActiveEssayId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');

  // Inline teacher override state inside essay detail modal
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState(0);
  const [editLang, setEditLang] = useState(0);
  const [editOrg, setEditOrg] = useState(0);
  const [editTotal, setEditTotal] = useState(0);
  const [editComment, setEditComment] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [regradingId, setRegradingId] = useState<string | null>(null);

  const activeEssay = useMemo(
    () => essays.find((e) => e.id === activeEssayId) || null,
    [essays, activeEssayId]
  );

  const hasSubScores =
    activeEssay !== null &&
    activeEssay.content_score !== null &&
    activeEssay.language_score !== null &&
    activeEssay.organization_score !== null;

  // Live SSE + fallback polling while batch AI grading is running
  useEffect(() => {
    if (!isRunning) return;

    let closed = false;
    let pollTimer: number | null = null;

    const stopFallbackPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startFallbackPolling = () => {
      if (closed || pollTimer !== null) return;
      pollTimer = window.setInterval(async () => {
        if (closed) return;
        try {
          const res = await api.getTask(task.id);
          if (!closed) onTaskUpdated(res.task);
        } catch {
          // ignore transient poll errors
        }
      }, 2500);
    };

    const es = new EventSource(`/api/tasks/${task.id}/events`, { withCredentials: true });
    es.onmessage = (ev) => {
      if (closed) return;
      stopFallbackPolling();
      try {
        const parsed = JSON.parse(ev.data);
        if (parsed?.task) {
          onTaskUpdated(parsed.task);
        }
      } catch {
        // ignore parse errors
      }
    };

    es.onerror = () => {
      if (closed) return;
      startFallbackPolling();
    };

    return () => {
      closed = true;
      es.close();
      stopFallbackPolling();
    };
  }, [task.id, isRunning, onTaskUpdated]);

  const initEditForm = (essay: Essay) => {
    setEditContent(essay.content_score ?? 0);
    setEditLang(essay.language_score ?? 0);
    setEditOrg(essay.organization_score ?? 0);
    setEditTotal(essay.total_score ?? 0);
    setEditComment(essay.comment || '');
  };

  const openModal = (essay: Essay) => {
    setActiveEssayId(essay.id);
    setModalError('');
    setEditing(false);
    initEditForm(essay);
  };

  const triggerBatch = async (opts: { regrade_all_ai?: boolean; essay_ids?: string[] }) => {
    setError('');
    if (!hasApiKey) {
      setError('请先配置 API Key 后再运行 AI 批改');
      onOpenSettings();
      return;
    }
    setActionBusy(true);
    try {
      const res = await api.startAiGrading(task.id, opts);
      onTaskUpdated(res.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动 AI 批改失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSingleRegrade = async (essayId: string) => {
    setModalError('');
    if (!hasApiKey) {
      setModalError('请先配置 API Key 后再运行 AI 批改');
      onOpenSettings();
      return;
    }
    setEditing(false);
    setRegradingId(essayId);
    try {
      const res = await api.startAiGrading(task.id, { essay_ids: [essayId] });
      onTaskUpdated(res.task);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '单篇重新批改失败');
    } finally {
      setRegradingId(null);
    }
  };

  const handleSaveEdit = async () => {
    if (!activeEssay) return;
    setModalError('');
    setSavingEdit(true);
    try {
      const res = await api.patchEssay(task.id, activeEssay.id, {
        content_score: hasSubScores ? editContent : null,
        language_score: hasSubScores ? editLang : null,
        organization_score: hasSubScores ? editOrg : null,
        total_score: hasSubScores
          ? Math.min(25, Math.max(0, Math.round((editContent + editLang + editOrg) * 2) / 2))
          : editTotal,
        comment: editComment,
      });
      onTaskUpdated(res.task);
      setEditing(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '保存修改失败');
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredEssays = useMemo(() => {
    const base = essays.filter((e) => {
      if (filter === 'ai') return e.status === 'ai_graded';
      if (filter === 'human') return e.status === 'human_graded';
      if (filter === 'failed') return e.status === 'failed';
      if (filter === 'pending') return e.status === 'pending' || e.status === 'ai_queued' || e.status === 'ai_grading';
      return true;
    });
    if (sortBy === 'score_desc') {
      return [...base].sort((a, b) => (b.total_score ?? -1) - (a.total_score ?? -1));
    }
    if (sortBy === 'score_asc') {
      return [...base].sort((a, b) => (a.total_score ?? 999) - (b.total_score ?? 999));
    }
    return base;
  }, [essays, filter, sortBy]);

  const progressPct =
    stats.total_count > 0 ? Math.round((stats.graded_count / stats.total_count) * 100) : 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Live AI Job Progress Banner */}
      {isRunning && (
        <div className="bg-gradient-to-r from-indigo-600 to-blue-600 rounded-2xl p-5 text-white shadow-md space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Loader2 className="w-5 h-5 animate-spin" />
              <div>
                <div className="font-bold text-base">
                  正在并行调用多模态大模型批量批改作文...
                </div>
                <div className="text-xs text-indigo-100">
                  依据上海高考评分标准及 {stats.human_count} 篇人工标杆 · 正在批改 {stats.grading_count} 篇 · 排队 {stats.queued_count} 篇
                </div>
              </div>
            </div>
            <div className="text-lg font-extrabold font-mono">
              {stats.graded_count} / {stats.total_count} ({progressPct}%)
            </div>
          </div>
          <div className="w-full h-2.5 bg-white/20 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all duration-300 rounded-full"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {(task.ai_job_error || error) && (
        <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-4 py-3 text-sm text-rose-800 dark:text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error || task.ai_job_error}</span>
        </div>
      )}

      {/* Summary Stats & Band Distribution */}
      <div className="grid lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 p-5 grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">已批改 / 总篇数</div>
            <div className="text-2xl font-extrabold text-slate-900 dark:text-neutral-100 mt-1">
              {stats.graded_count}
              <span className="text-sm font-normal text-slate-400 dark:text-neutral-500"> / {stats.total_count}</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">
              人工标杆 {stats.human_count} · AI {stats.ai_count}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">班级平均分</div>
            <div className="text-2xl font-extrabold text-indigo-600 dark:text-indigo-400 mt-1">
              {stats.avg_score !== null ? stats.avg_score : '—'}
              <span className="text-sm font-normal text-slate-400 dark:text-neutral-500"> / 25</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">
              最高 {stats.max_score ?? '—'} · 最低 {stats.min_score ?? '—'}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">内容均分</div>
            <div className="text-2xl font-extrabold text-slate-800 dark:text-neutral-100 mt-1">
              {stats.avg_content ?? '—'}
              <span className="text-sm font-normal text-slate-400 dark:text-neutral-500"> / 10</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">满分 10 分</div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">语言均分</div>
            <div className="text-2xl font-extrabold text-slate-800 dark:text-neutral-100 mt-1">
              {stats.avg_language ?? '—'}
              <span className="text-sm font-normal text-slate-400 dark:text-neutral-500"> / 10</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">满分 10 分</div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-neutral-400">组织结构均分</div>
            <div className="text-2xl font-extrabold text-slate-800 dark:text-neutral-100 mt-1">
              {stats.avg_organization ?? '—'}
              <span className="text-sm font-normal text-slate-400 dark:text-neutral-500"> / 5</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-0.5">满分 5 分</div>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 p-5 flex flex-col justify-between gap-2.5">
          <div className="text-xs font-bold text-slate-700 dark:text-neutral-200">上海高考档次分布 (A–E)</div>
          <div className="grid grid-cols-5 gap-2 items-end h-20 pt-2">
            {(['A', 'B', 'C', 'D', 'E'] as const).map((band) => {
              const cnt = stats.band_distribution[band] || 0;
              const maxBand = Math.max(1, ...Object.values(stats.band_distribution));
              const hPct = Math.round((cnt / maxBand) * 100);
              return (
                <div key={band} className="flex flex-col items-center gap-1 h-full justify-end">
                  <span className="text-[11px] font-bold text-slate-700 dark:text-neutral-200">{cnt}</span>
                  <div className="w-full bg-slate-100 dark:bg-neutral-900 rounded-t-md h-12 flex items-end overflow-hidden">
                    <div
                      className={`w-full ${BAND_META[band].colorClass} rounded-t-md transition-all`}
                      style={{ height: `${cnt > 0 ? Math.max(18, hPct) : 0}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-neutral-400">{band}档</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `全部 (${essays.length})` },
            { id: 'ai', label: `AI 批改 (${stats.ai_count})` },
            { id: 'human', label: `人工标杆 (${stats.human_count})` },
            { id: 'pending', label: `待处理 (${stats.pending_count + stats.queued_count + stats.grading_count})` },
            { id: 'failed', label: `失败 (${stats.failed_count})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                filter === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-neutral-700 text-slate-600 dark:text-neutral-300 hover:bg-slate-200 dark:hover:bg-neutral-600'
              }`}
            >
              {tab.label}
            </button>
          ))}

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="ml-1 rounded-lg border border-slate-200 dark:border-neutral-600 px-2.5 py-1.5 text-xs text-slate-700 dark:text-neutral-200 bg-white dark:bg-neutral-900 outline-none"
          >
            <option value="default">按上传顺序</option>
            <option value="score_desc">总分从高到低</option>
            <option value="score_asc">总分从低到高</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBackToCalibrate}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-700 text-xs font-medium text-slate-700 dark:text-neutral-200 cursor-pointer"
          >
            补充人工标杆
          </button>

          {(stats.pending_count > 0 || stats.failed_count > 0) && !isRunning && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => triggerBatch({ regrade_all_ai: false })}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {stats.failed_count > 0 && stats.pending_count === 0
                ? `重试失败项 (${stats.failed_count})`
                : `AI 批改剩余 (${stats.pending_count + stats.failed_count})`}
            </button>
          )}

          {stats.ai_count > 0 && !isRunning && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => {
                if (window.confirm('将保留您的人工标杆作文，仅使用最新标杆重新对所有 AI 批改作文打分，确定吗？')) {
                  void triggerBatch({ regrade_all_ai: true });
                }
              }}
              className="px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重批全部 AI 作文
            </button>
          )}

          <a
            href={api.exportCsvUrl(task.id)}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            导出 CSV 成绩单
          </a>
        </div>
      </div>

      {/* Essays Result Grid */}
      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredEssays.map((essay) => {
          const bandInfo = essay.band ? BAND_META[essay.band] : null;
          return (
            <div
              key={essay.id}
              onClick={() => openModal(essay)}
              className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 hover:border-indigo-400 dark:hover:border-indigo-500 hover:shadow-md transition overflow-hidden flex flex-col cursor-pointer"
            >
              <div className="p-4 flex gap-3.5">
                <img
                  src={essay.thumb_url || essay.image_url}
                  alt={essay.student_label}
                  className="w-20 h-26 object-cover rounded-xl border border-slate-200 dark:border-neutral-700 shrink-0 bg-slate-100 dark:bg-neutral-900"
                  loading="lazy"
                />

                <div className="min-w-0 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-bold text-slate-900 dark:text-neutral-100 truncate">{essay.student_label}</h4>
                      {(essay.status === 'human_graded' || essay.status === 'ai_graded') &&
                      essay.total_score !== null ? (
                        <div className="text-right shrink-0">
                          <span className="text-xl font-extrabold text-indigo-700 dark:text-indigo-400">{essay.total_score}</span>
                          <span className="text-xs text-slate-400 dark:text-neutral-500">/25</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      {essay.status === 'human_graded' && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold">
                          人工标杆
                        </span>
                      )}
                      {essay.status === 'ai_graded' && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-semibold">
                          {essay.grader_type === 'ai_edited' ? 'AI批改 · 师调' : 'AI 批改'}
                        </span>
                      )}
                      {essay.status === 'ai_grading' && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 font-semibold inline-flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          批改中
                        </span>
                      )}
                      {essay.status === 'ai_queued' && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-neutral-700 text-slate-600 dark:text-neutral-300 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          排队中
                        </span>
                      )}
                      {essay.status === 'failed' && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-semibold">
                          批改失败
                        </span>
                      )}
                      {bandInfo && (
                        <span className={`text-[11px] px-2 py-0.5 rounded-full border font-semibold ${bandInfo.badgeClass}`}>
                          {essay.band}档
                        </span>
                      )}
                    </div>
                  </div>

                  {(essay.status === 'human_graded' || essay.status === 'ai_graded') &&
                    essay.total_score !== null && (
                    <div className="text-[11px] text-slate-500 dark:text-neutral-400 mt-2 flex gap-2">
                      <span>内容 {essay.content_score ?? '—'}/10</span>
                      <span>·</span>
                      <span>语言 {essay.language_score ?? '—'}/10</span>
                      <span>·</span>
                      <span>结构 {essay.organization_score ?? '—'}/5</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="px-4 py-3 bg-slate-50/70 dark:bg-neutral-900/60 border-t border-slate-100 dark:border-neutral-700 text-xs text-slate-600 dark:text-neutral-300 flex-1">
                {essay.status === 'failed' ? (
                  <p className="text-rose-600 dark:text-rose-400 line-clamp-2">{essay.error_message || '调用模型失败'}</p>
                ) : essay.comment ? (
                  <p className="line-clamp-3 leading-relaxed">{essay.comment}</p>
                ) : (
                  <p className="text-slate-400 dark:text-neutral-500">等待大模型批改...</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Essay Detail Modal */}
      {activeEssay && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white dark:bg-neutral-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-neutral-700 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-900/70">
              <div className="flex items-center gap-3">
                <h3 className="text-lg font-bold text-slate-900 dark:text-neutral-100">{activeEssay.student_label}</h3>
                {activeEssay.band && BAND_META[activeEssay.band] && (
                  <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${BAND_META[activeEssay.band].badgeClass}`}>
                    {BAND_META[activeEssay.band].label}
                  </span>
                )}
                {activeEssay.word_count_estimate !== null && (
                  <span className="text-xs text-slate-500 dark:text-neutral-400">估算词数：约 {activeEssay.word_count_estimate} 词</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {activeEssay.status !== 'human_graded' && (
                  <button
                    type="button"
                    disabled={regradingId === activeEssay.id || isRunning}
                    onClick={() => handleSingleRegrade(activeEssay.id)}
                    className="px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${regradingId === activeEssay.id ? 'animate-spin' : ''}`} />
                    单篇重新批改
                  </button>
                )}
                {(activeEssay.status === 'human_graded' || activeEssay.status === 'ai_graded') && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!editing) {
                        initEditForm(activeEssay);
                      }
                      setEditing(!editing);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-700 text-xs font-semibold text-slate-700 dark:text-neutral-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    {editing ? '取消微调' : '微调分数/评语'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveEssayId(null);
                    setModalError('');
                  }}
                  className="p-1.5 rounded-lg text-slate-400 dark:text-neutral-400 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-200/70 dark:hover:bg-neutral-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto grid lg:grid-cols-12 gap-5">
              <div className="lg:col-span-6">
                <ImageViewer
                  src={activeEssay.image_url}
                  alt={activeEssay.student_label}
                  heightClass="h-[520px]"
                />
              </div>

              <div className="lg:col-span-6 space-y-4">
                {modalError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-sm text-rose-800 dark:text-rose-300 flex items-center justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                      <span>{modalError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setModalError('')}
                      className="p-1 rounded-lg text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition cursor-pointer shrink-0"
                      aria-label="关闭错误提示"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {editing && (activeEssay.status === 'human_graded' || activeEssay.status === 'ai_graded') ? (
                  <div className="bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-4 space-y-3">
                    <div className="text-sm font-bold text-amber-900 dark:text-amber-300">教师微调评分与评语</div>
                    {hasSubScores ? (
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-neutral-300 mb-1">内容 (0–10)</label>
                          <NumberInput
                            min={0}
                            max={10}
                            step={0.5}
                            snapStep={0.5}
                            emptyFallback={0}
                            value={editContent}
                            onChange={setEditContent}
                            aria-label="编辑内容分"
                            className="w-full rounded-lg border border-slate-300 dark:border-neutral-600 px-2.5 py-1.5 text-sm bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-neutral-300 mb-1">语言 (0–10)</label>
                          <NumberInput
                            min={0}
                            max={10}
                            step={0.5}
                            snapStep={0.5}
                            emptyFallback={0}
                            value={editLang}
                            onChange={setEditLang}
                            aria-label="编辑语言分"
                            className="w-full rounded-lg border border-slate-300 dark:border-neutral-600 px-2.5 py-1.5 text-sm bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-neutral-300 mb-1">结构 (0–5)</label>
                          <NumberInput
                            min={0}
                            max={5}
                            step={0.5}
                            snapStep={0.5}
                            emptyFallback={0}
                            value={editOrg}
                            onChange={setEditOrg}
                            aria-label="编辑结构分"
                            className="w-full rounded-lg border border-slate-300 dark:border-neutral-600 px-2.5 py-1.5 text-sm bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-neutral-300 mb-1">总分 (0–25)</label>
                        <NumberInput
                          min={0}
                          max={25}
                          step={0.5}
                          snapStep={0.5}
                          emptyFallback={0}
                          value={editTotal}
                          onChange={setEditTotal}
                          aria-label="编辑总分"
                          className="w-32 rounded-lg border border-slate-300 dark:border-neutral-600 px-2.5 py-1.5 text-sm bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 outline-none focus:border-indigo-500"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-neutral-300 mb-1">评语</label>
                      <textarea
                        rows={4}
                        value={editComment}
                        onChange={(e) => setEditComment(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-neutral-600 px-3 py-2 text-sm bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 outline-none focus:border-indigo-500"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={handleSaveEdit}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingEdit ? '保存中...' : '保存修改'}
                    </button>
                  </div>
                ) : (activeEssay.status === 'human_graded' || activeEssay.status === 'ai_graded') &&
                  activeEssay.total_score !== null ? (
                  <div className="grid grid-cols-4 gap-2.5 bg-indigo-50/60 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900 rounded-xl p-4 text-center">
                    <div>
                      <div className="text-xs text-slate-500 dark:text-neutral-400">总分</div>
                      <div className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300">
                        {activeEssay.total_score ?? '—'}
                        <span className="text-xs font-normal text-slate-400 dark:text-neutral-500">/25</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-neutral-400">内容</div>
                      <div className="text-lg font-bold text-slate-800 dark:text-neutral-100 mt-1">
                        {activeEssay.content_score ?? '—'}<span className="text-xs font-normal text-slate-400 dark:text-neutral-500">/10</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-neutral-400">语言</div>
                      <div className="text-lg font-bold text-slate-800 dark:text-neutral-100 mt-1">
                        {activeEssay.language_score ?? '—'}<span className="text-xs font-normal text-slate-400 dark:text-neutral-500">/10</span>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-neutral-400">组织结构</div>
                      <div className="text-lg font-bold text-slate-800 dark:text-neutral-100 mt-1">
                        {activeEssay.organization_score ?? '—'}<span className="text-xs font-normal text-slate-400 dark:text-neutral-500">/5</span>
                      </div>
                    </div>
                  </div>
                ) : null}

                {activeEssay.status === 'failed' && activeEssay.error_message && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3.5 text-sm text-rose-700 dark:text-rose-300">
                    <div className="font-bold mb-1">失败原因：</div>
                    {activeEssay.error_message}
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 dark:border-neutral-700 p-4 space-y-2">
                  <div className="text-sm font-bold text-slate-800 dark:text-neutral-100">总体评语</div>
                  <p className="text-sm text-slate-700 dark:text-neutral-300 leading-relaxed whitespace-pre-wrap">
                    {activeEssay.comment || '暂无评语'}
                  </p>
                </div>

                {(activeEssay.strengths?.length > 0 || activeEssay.improvements?.length > 0) && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    {activeEssay.strengths?.length > 0 && (
                      <div className="rounded-xl bg-emerald-50/60 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3.5 space-y-1.5">
                        <div className="text-xs font-bold text-emerald-900 dark:text-emerald-300 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          作文亮点
                        </div>
                        <ul className="text-xs text-emerald-800 dark:text-emerald-200/90 space-y-1 list-disc list-inside">
                          {activeEssay.strengths.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {activeEssay.improvements?.length > 0 && (
                      <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3.5 space-y-1.5">
                        <div className="text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" />
                          扣分点与修改建议
                        </div>
                        <ul className="text-xs text-amber-900 dark:text-amber-200/90 space-y-1 list-disc list-inside">
                          {activeEssay.improvements.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {activeEssay.transcription && (
                  <details className="rounded-xl border border-slate-200 dark:border-neutral-700 p-3.5 text-xs">
                    <summary className="font-bold text-slate-700 dark:text-neutral-200 cursor-pointer">
                      查看多模态模型识别的学生作文原文
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap font-sans text-slate-600 dark:text-neutral-300 leading-relaxed bg-slate-50 dark:bg-neutral-900 p-3 rounded-lg">
                      {activeEssay.transcription}
                    </pre>
                  </details>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
