import React, { useEffect, useState } from 'react';
import { BookOpen, Loader2, ArrowRight, Sparkles } from 'lucide-react';
import type { SamplePrompt } from '../types';
import { NumberInput } from './NumberInput';

interface StepPromptProps {
  initialValues?: {
    title: string;
    prompt_text: string;
    rubric_notes: string;
    word_count_min: number;
    word_count_max: number;
  };
  samples?: SamplePrompt[];
  isNew: boolean;
  onSave: (values: {
    title: string;
    prompt_text: string;
    rubric_notes: string;
    word_count_min: number;
    word_count_max: number;
  }) => Promise<void>;
  onOpenRubric: () => void;
}

export const StepPrompt: React.FC<StepPromptProps> = ({
  initialValues,
  samples,
  isNew,
  onSave,
  onOpenRubric,
}) => {
  const [title, setTitle] = useState(initialValues?.title || '');
  const [promptText, setPromptText] = useState(initialValues?.prompt_text || '');
  const [rubricNotes, setRubricNotes] = useState(initialValues?.rubric_notes || '');
  const [wordMin, setWordMin] = useState(initialValues?.word_count_min ?? 120);
  const [wordMax, setWordMax] = useState(initialValues?.word_count_max ?? 150);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!initialValues) return;
    setTitle(initialValues.title || '');
    setPromptText(initialValues.prompt_text || '');
    setRubricNotes(initialValues.rubric_notes || '');
    setWordMin(initialValues.word_count_min ?? 120);
    setWordMax(initialValues.word_count_max ?? 150);
  }, [
    initialValues?.title,
    initialValues?.prompt_text,
    initialValues?.rubric_notes,
    initialValues?.word_count_min,
    initialValues?.word_count_max,
  ]);

  const handleFillSample = (sample: SamplePrompt) => {
    setTitle(sample.title);
    setPromptText(sample.prompt_text);
    setRubricNotes(sample.rubric_notes);
    setWordMin(sample.word_count_min);
    setWordMax(sample.word_count_max);
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!title.trim() || !promptText.trim()) {
      setError('请填写任务名称与作文题目内容');
      return;
    }
    if (wordMin > wordMax) {
      setError('最少词数不能大于最多词数');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        title: title.trim(),
        prompt_text: promptText.trim(),
        rubric_notes: rubricNotes.trim(),
        word_count_min: wordMin,
        word_count_max: wordMax,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
      <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 shadow-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100 dark:border-neutral-700 bg-slate-50/70 dark:bg-neutral-800/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-neutral-100">第一步：输入英语作文题目与要求</h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-neutral-400 mt-0.5">
              平台默认内置《上海高考英语书面表达 25 分制评分标准》，AI 将结合题干要点与后续人工标杆进行批改。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenRubric}
            className="px-3.5 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-4 h-4" />
            查看上海高考评分标准
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {isNew && samples && samples.length > 0 && (
            <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-800/70 bg-indigo-50/50 dark:bg-indigo-950/30 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-300">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>快速填入上海高考示例题</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {samples.map((sample, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleFillSample(sample)}
                    className="px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-neutral-800 hover:bg-indigo-50 dark:hover:bg-indigo-900/50 hover:border-indigo-300 dark:hover:border-indigo-600 text-xs font-medium text-slate-700 dark:text-neutral-200 transition cursor-pointer text-left"
                  >
                    {sample.title}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-neutral-200 mb-1.5">
              批改任务名称 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：高三(1)班 期中模拟英语作文批改"
              className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-neutral-200 mb-1.5">
              作文题目内容（Directions / Prompt） <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={6}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="请完整粘贴或输入本次作文题目、写作情境、必含要点及文体要求..."
              className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2.5 text-sm leading-relaxed focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold text-slate-700 dark:text-neutral-200 mb-1.5">
                教师补充评分要点 / 扣分规则 <span className="text-slate-400 dark:text-neutral-500 font-normal">(可选)</span>
              </label>
              <textarea
                rows={3}
                value={rubricNotes}
                onChange={(e) => setRubricNotes(e.target.value)}
                placeholder="例如：必须包含三个要点（1... 2... 3...），缺少一个要点内容分最高给 C 档；书信格式缺失扣 1 分。"
                className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 dark:text-neutral-200 mb-1.5">
                建议词数范围
              </label>
              <div className="flex items-center gap-2">
                <NumberInput
                  min={30}
                  max={500}
                  step={10}
                  snapStep={1}
                  emptyFallback={120}
                  value={wordMin}
                  onChange={setWordMin}
                  aria-label="最少词数"
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 px-3 py-2 text-sm text-center outline-none focus:border-indigo-500"
                />
                <span className="text-slate-400 dark:text-neutral-500">–</span>
                <NumberInput
                  min={50}
                  max={800}
                  step={10}
                  snapStep={1}
                  emptyFallback={150}
                  value={wordMax}
                  onChange={setWordMax}
                  aria-label="最多词数"
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 px-3 py-2 text-sm text-center outline-none focus:border-indigo-500"
                />
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-neutral-400">上海高考常规要求 120–150 词</p>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 px-4 py-2.5 text-sm">
              {error}
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {isNew ? '保存题目并进入下一步：上传作文' : '保存修改并前往上传作文'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
