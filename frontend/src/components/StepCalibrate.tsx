import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Dices,
  Loader2,
  Save,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import { BAND_META, computeBandLocal } from '../rubricData';
import type { Essay, GradingTask } from '../types';
import { ImageViewer } from './ImageViewer';
import { NumberInput } from './NumberInput';

interface StepCalibrateProps {
  task: GradingTask;
  hasApiKey: boolean;
  onTaskUpdated: (task: GradingTask) => void;
  onOpenRubric: () => void;
  onOpenSettings: () => void;
  onEnterResults: () => void;
}

export const StepCalibrate: React.FC<StepCalibrateProps> = ({
  task,
  hasApiKey,
  onTaskUpdated,
  onOpenRubric,
  onOpenSettings,
  onEnterResults,
}) => {
  const essays = useMemo(() => task.essays || [], [task.essays]);
  const humanEssays = essays.filter((e) => e.status === 'human_graded');
  const pendingEssays = essays.filter((e) => e.status === 'pending');
  const remainingForAiCount = essays.filter((e) => e.status === 'pending' || e.status === 'failed').length;

  const [selectedEssay, setSelectedEssay] = useState<Essay | null>(null);
  const initialPickedTaskRef = useRef<string | null>(null);
  const [pickingRandom, setPickingRandom] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [startingAi, setStartingAi] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Scoring mode: 3 sub-scores (Shanghai standard) or direct total score
  const [directMode, setDirectMode] = useState(false);
  const [contentScore, setContentScore] = useState<number>(8);
  const [languageScore, setLanguageScore] = useState<number>(7.5);
  const [orgScore, setOrgScore] = useState<number>(3.5);
  const [directTotal, setDirectTotal] = useState<number>(19);
  const [comment, setComment] = useState<string>('');

  const computedTotal = directMode
    ? directTotal
    : Math.min(25, Math.max(0, Math.round((contentScore + languageScore + orgScore) * 2) / 2));
  const currentBand = computeBandLocal(computedTotal);
  const linkageWarning = !directMode && contentScore + languageScore < 15 && orgScore >= 4;

  const loadEssayIntoForm = (essay: Essay | null) => {
    setSelectedEssay(essay);
    setError('');
    setNotice('');
    if (!essay) return;
    if (essay.status === 'human_graded' && essay.total_score !== null) {
      if (
        essay.content_score !== null &&
        essay.language_score !== null &&
        essay.organization_score !== null
      ) {
        setDirectMode(false);
        setContentScore(essay.content_score);
        setLanguageScore(essay.language_score);
        setOrgScore(essay.organization_score);
      } else {
        setDirectMode(true);
        setDirectTotal(essay.total_score);
      }
      setComment(essay.comment || '');
    } else {
      setDirectMode(false);
      setContentScore(8);
      setLanguageScore(7.5);
      setOrgScore(3.5);
      setDirectTotal(19);
      setComment('');
    }
  };

  const drawRandomEssay = async (excludeId?: string) => {
    setPickingRandom(true);
    setError('');
    try {
      const res = await api.pickRandomUngraded(task.id, excludeId);
      if (res.essay) {
        loadEssayIntoForm(res.essay);
      } else if (essays.length > 0) {
        loadEssayIntoForm(essays[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '随机抽取作文失败');
    } finally {
      setPickingRandom(false);
    }
  };

  // Pick initial random essay when entering calibration stage, and keep selectedEssay synced on updates
  useEffect(() => {
    if (essays.length === 0) return;
    if (!selectedEssay || selectedEssay.task_id !== task.id) {
      if (initialPickedTaskRef.current === task.id) return;
      initialPickedTaskRef.current = task.id;
      if (pendingEssays.length > 0) {
        void drawRandomEssay();
      } else {
        loadEssayIntoForm(essays[0]);
      }
    } else {
      const latest = essays.find((e) => e.id === selectedEssay.id);
      if (latest && latest !== selectedEssay) {
        setSelectedEssay(latest);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, essays]);

  const handleRotate = async () => {
    if (!selectedEssay) return;
    setRotating(true);
    try {
      const rotRes = await api.rotateEssay(task.id, selectedEssay.id, 90);
      const taskRes = await api.getTask(task.id);
      onTaskUpdated(taskRes.task);
      setSelectedEssay(rotRes.essay);
    } catch (err) {
      setError(err instanceof Error ? err.message : '旋转图片失败');
    } finally {
      setRotating(false);
    }
  };

  const handleSaveHumanGrade = async (drawNextAfterSave: boolean) => {
    if (!selectedEssay) return;
    if (!comment.trim()) {
      setError('请填写批改意见，作为大模型学习您评分尺度与风格的重要依据。');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await api.submitHumanGrade(task.id, selectedEssay.id, {
        total_score: computedTotal,
        content_score: directMode ? null : contentScore,
        language_score: directMode ? null : languageScore,
        organization_score: directMode ? null : orgScore,
        comment: comment.trim(),
      });
      onTaskUpdated(res.task);

      if (drawNextAfterSave) {
        const nextPick = await api.pickRandomUngraded(task.id, selectedEssay.id);
        if (nextPick.essay) {
          loadEssayIntoForm(nextPick.essay);
          setNotice('已保存人工标杆，并为您随机抽取下一篇待批作文！');
        } else {
          const updated = res.task.essays?.find((e) => e.id === selectedEssay.id) || null;
          setSelectedEssay(updated);
          setNotice('已保存！所有作文均已批改完毕，可直接进入总览阶段。');
        }
      } else {
        const updated = res.task.essays?.find((e) => e.id === selectedEssay.id) || null;
        setSelectedEssay(updated);
        setNotice('当前作文的人工评分与批改意见已保存！');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleStartAiBatch = async () => {
    setError('');
    if (humanEssays.length < 1) {
      setError('请至少人工批改 1 篇作文作为评分依据，然后再启动 AI 并行批改。');
      return;
    }
    if (remainingForAiCount === 0) {
      onEnterResults();
      return;
    }
    if (!hasApiKey) {
      setError('尚未配置 API Key，请先在弹出的配置界面填写 DeepSeek API Key（或自定义兼容接口）。');
      onOpenSettings();
      return;
    }
    setStartingAi(true);
    try {
      const res = await api.startAiGrading(task.id, { regrade_all_ai: false });
      onTaskUpdated(res.task);
      onEnterResults();
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动 AI 批改失败');
    } finally {
      setStartingAi(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Top Calibration Status & Next Stage Bar */}
      <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-neutral-100">
              第三步：人工随机批改（模型评分校准依据）
            </h2>
            <span
              className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
                humanEssays.length >= 1
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                  : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
              }`}
            >
              已人工批改 {humanEssays.length} 篇（至少 1 篇）
            </span>
            <span className="text-xs text-slate-500 dark:text-neutral-400">
              待批 {pendingEssays.length} 篇 / 共 {essays.length} 篇
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-neutral-400">
            建议随机抽取不同水平作文批改 1–3 篇，给出分数和具体评语；完成后您可随时点击右侧按钮进入 AI 并行批改。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowPrompt(!showPrompt)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-700 text-xs font-medium cursor-pointer"
          >
            {showPrompt ? '收起作文题目' : '查看作文题目'}
          </button>
          <button
            type="button"
            onClick={onOpenRubric}
            className="px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            上海高考评分细则
          </button>
          <button
            type="button"
            disabled={humanEssays.length < 1 || startingAi}
            onClick={handleStartAiBatch}
            className={`px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 shadow-sm transition ${
              humanEssays.length >= 1
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                : 'bg-slate-200 dark:bg-neutral-700 text-slate-500 dark:text-neutral-400 cursor-not-allowed'
            }`}
          >
            {startingAi ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            {remainingForAiCount > 0
              ? `随时进入下一阶段：AI 并行批改剩余 ${remainingForAiCount} 篇`
              : '全部已批改，进入评分总览'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showPrompt && (
        <div className="bg-indigo-50/60 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-2xl p-4 text-sm text-slate-800 dark:text-neutral-200 space-y-2">
          <div className="font-bold text-indigo-900 dark:text-indigo-200">作文题目：{task.title}（建议 {task.word_count_min}–{task.word_count_max} 词）</div>
          <div className="whitespace-pre-wrap leading-relaxed">{task.prompt_text}</div>
          {task.rubric_notes && (
            <div className="text-xs text-indigo-800 dark:text-indigo-200 bg-white/80 dark:bg-neutral-900/70 rounded-xl p-2.5 border border-indigo-100 dark:border-indigo-900">
              <span className="font-semibold">教师补充要点：</span>
              {task.rubric_notes}
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      {selectedEssay && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          {/* Left: Essay Image Viewer + Sample Strip */}
          <div className="lg:col-span-7 space-y-4">
            <ImageViewer
              src={selectedEssay.image_url}
              alt={`${selectedEssay.student_label} (${selectedEssay.original_filename})`}
              onRotate={handleRotate}
              rotating={rotating}
              heightClass="h-[540px]"
            />

            {/* Essay Selector Strip */}
            <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700 dark:text-neutral-200">快速切换作文（点击查看或重批）</span>
                <span className="text-slate-400 dark:text-neutral-500">绿色 = 已作为人工标杆</span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {essays.map((e, idx) => {
                  const isCurrent = e.id === selectedEssay.id;
                  const isHuman = e.status === 'human_graded';
                  return (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => loadEssayIntoForm(e)}
                      className={`shrink-0 px-3 py-2 rounded-xl border text-xs font-medium transition text-left cursor-pointer ${
                        isCurrent
                          ? 'border-indigo-600 dark:border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-900 dark:text-indigo-100 ring-2 ring-indigo-200 dark:ring-indigo-900'
                          : isHuman
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60'
                          : 'border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-900 text-slate-700 dark:text-neutral-300 hover:border-slate-300 dark:hover:border-neutral-600'
                      }`}
                    >
                      <div className="font-semibold truncate max-w-[100px]">
                        #{idx + 1} {e.student_label}
                      </div>
                      <div className="text-[11px] opacity-80">
                        {isHuman ? `标杆 ${e.total_score}分` : e.status === 'ai_graded' ? `AI ${e.total_score}分` : '待批改'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Scoring & Feedback Panel */}
          <div className="lg:col-span-5 bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 shadow-xs p-5 space-y-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-neutral-700">
              <div>
                <div className="text-xs text-slate-500 dark:text-neutral-400">当前批改作文</div>
                <div className="text-base font-bold text-slate-900 dark:text-neutral-100 flex items-center gap-2">
                  {selectedEssay.student_label}
                  {selectedEssay.status === 'human_graded' && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-semibold">
                      已人工标杆
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={pickingRandom || pendingEssays.length === 0}
                onClick={() => drawRandomEssay(selectedEssay.id)}
                className="px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {pickingRandom ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Dices className="w-3.5 h-3.5" />
                )}
                随机抽取一篇
              </button>
            </div>

            {/* Score Input Section */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-800 dark:text-neutral-100">评分（上海高考 25 分制）</span>
                <button
                  type="button"
                  onClick={() => {
                    if (!directMode) setDirectTotal(computedTotal);
                    setDirectMode(!directMode);
                  }}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
                >
                  {directMode ? '切换为分项打分 (内容+语言+结构)' : '切换为仅填总分'}
                </button>
              </div>

              {!directMode ? (
                <div className="space-y-3 bg-slate-50 dark:bg-neutral-900/70 rounded-xl p-3.5 border border-slate-200 dark:border-neutral-700">
                  <div>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1.5">
                      <span>内容 Content (满分 10)</span>
                      <div className="flex items-center gap-1.5">
                        <NumberInput
                          min={0}
                          max={10}
                          step={0.5}
                          snapStep={0.5}
                          emptyFallback={0}
                          value={contentScore}
                          onChange={setContentScore}
                          aria-label="内容分数"
                          className="w-16 rounded-lg border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 px-2 py-1 text-right text-xs font-bold text-indigo-700 dark:text-indigo-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                        />
                        <span className="text-slate-500 dark:text-neutral-400">分</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={0.5}
                      value={contentScore}
                      onChange={(e) => setContentScore(Number(e.target.value))}
                      className="w-full accent-indigo-600 dark:accent-indigo-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1.5">
                      <span>语言 Language (满分 10)</span>
                      <div className="flex items-center gap-1.5">
                        <NumberInput
                          min={0}
                          max={10}
                          step={0.5}
                          snapStep={0.5}
                          emptyFallback={0}
                          value={languageScore}
                          onChange={setLanguageScore}
                          aria-label="语言分数"
                          className="w-16 rounded-lg border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 px-2 py-1 text-right text-xs font-bold text-indigo-700 dark:text-indigo-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                        />
                        <span className="text-slate-500 dark:text-neutral-400">分</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={0.5}
                      value={languageScore}
                      onChange={(e) => setLanguageScore(Number(e.target.value))}
                      className="w-full accent-indigo-600 dark:accent-indigo-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1.5">
                      <span>组织结构 Organization (满分 5)</span>
                      <div className="flex items-center gap-1.5">
                        <NumberInput
                          min={0}
                          max={5}
                          step={0.5}
                          snapStep={0.5}
                          emptyFallback={0}
                          value={orgScore}
                          onChange={setOrgScore}
                          aria-label="组织结构分数"
                          className="w-16 rounded-lg border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 px-2 py-1 text-right text-xs font-bold text-indigo-700 dark:text-indigo-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                        />
                        <span className="text-slate-500 dark:text-neutral-400">分</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={orgScore}
                      onChange={(e) => setOrgScore(Number(e.target.value))}
                      className="w-full accent-indigo-600 dark:accent-indigo-500"
                    />
                  </div>

                  {linkageWarning && (
                    <div className="flex items-start gap-1.5 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-lg p-2">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>上海高考联动提示：内容+语言低于 15 分时，组织结构通常不超过 3 分。</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-slate-50 dark:bg-neutral-900/70 rounded-xl p-4 border border-slate-200 dark:border-neutral-700 flex items-center justify-between gap-4">
                  <label className="text-sm font-semibold text-slate-700 dark:text-neutral-200">直接输入总分 (0–25)：</label>
                  <NumberInput
                    min={0}
                    max={25}
                    step={0.5}
                    snapStep={0.5}
                    emptyFallback={0}
                    value={directTotal}
                    onChange={setDirectTotal}
                    aria-label="直接总分"
                    className="w-28 rounded-xl border border-slate-300 dark:border-neutral-600 px-3 py-2 text-center text-lg font-bold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-neutral-800 outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <div className="flex items-center justify-between rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 px-4 py-3">
                <span className="text-sm font-semibold text-indigo-900 dark:text-indigo-200">当前总分与档次</span>
                <div className="flex items-center gap-2.5">
                  <span className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300">
                    {computedTotal} <span className="text-sm font-normal text-indigo-500 dark:text-indigo-400">/ 25</span>
                  </span>
                  <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${BAND_META[currentBand].badgeClass}`}>
                    {BAND_META[currentBand].label}
                  </span>
                </div>
              </div>
            </div>

            {/* Feedback Comment */}
            <div className="space-y-2">
              <label className="block text-sm font-bold text-slate-800 dark:text-neutral-100">
                批改意见与评分依据 <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={4}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="请写明为何给这个分数：要点是否齐全、语言亮点或主要错误、结构连贯度等。大模型将严格参照您的评语风格与松紧尺度打分。"
                className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2.5 text-sm leading-relaxed focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
              />
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 px-3.5 py-2.5 text-sm">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 px-3.5 py-2.5 text-sm flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveHumanGrade(true)}
                className="flex-1 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Dices className="w-4 h-4" />}
                保存并随机抽下一篇
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveHumanGrade(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-neutral-600 hover:bg-slate-50 dark:hover:bg-neutral-700 text-slate-700 dark:text-neutral-200 text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                仅保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
