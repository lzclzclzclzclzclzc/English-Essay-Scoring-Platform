import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Pencil,
  RotateCw,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api } from '../api';
import type { Essay, GradingTask } from '../types';

interface StepUploadProps {
  task: GradingTask;
  onTaskUpdated: (task: GradingTask) => void;
  onNextStep: () => void;
}

export const StepUpload: React.FC<StepUploadProps> = ({ task, onTaskUpdated, onNextStep }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const essays = task.essays || [];

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name));
    if (files.length === 0) {
      setError('请选择有效的图片文件（JPG / PNG / WebP 等）');
      return;
    }

    setError('');
    setUploading(true);
    try {
      const res = await api.uploadEssays(task.id, files);
      onTaskUpdated(res.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRotate = async (essay: Essay) => {
    setBusyId(essay.id);
    try {
      await api.rotateEssay(task.id, essay.id, 90);
      const refreshed = await api.getTask(task.id);
      onTaskUpdated(refreshed.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : '旋转失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (essay: Essay) => {
    setBusyId(essay.id);
    try {
      await api.deleteEssay(task.id, essay.id);
      const refreshed = await api.getTask(task.id);
      onTaskUpdated(refreshed.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveLabel = async (essay: Essay) => {
    const clean = editingLabel.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    try {
      const res = await api.patchEssay(task.id, essay.id, { student_label: clean });
      onTaskUpdated(res.task);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新名称失败');
    } finally {
      setEditingId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Dropzone */}
      <div className="bg-white dark:bg-neutral-800 rounded-2xl border border-slate-200 dark:border-neutral-700 shadow-sm p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-neutral-100">第二步：上传所有学生作文（一张照片一篇）</h2>
            <p className="text-sm text-slate-500 dark:text-neutral-400">
              支持批量选择多张照片或手机端直接拍照上传，系统会自动按文件名生成学生标识并自动修正照片方向。
            </p>
          </div>
          <button
            type="button"
            disabled={essays.length === 0}
            onClick={onNextStep}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-neutral-700 dark:disabled:text-neutral-400 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-sm transition cursor-pointer disabled:cursor-not-allowed"
          >
            进入人工随机批改 ({essays.length} 篇)
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => !uploading && fileInputRef.current?.click()}
          className={`rounded-2xl border-2 border-dashed p-8 text-center transition cursor-pointer ${
            dragging
              ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
              : 'border-slate-300 dark:border-neutral-600 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-slate-50/80 dark:hover:bg-neutral-700/40'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
          {uploading ? (
            <div className="flex flex-col items-center gap-2 text-indigo-600 dark:text-indigo-400">
              <Loader2 className="w-9 h-9 animate-spin" />
              <div className="text-sm font-semibold">正在上传并解析图片方向...</div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2.5">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <UploadCloud className="w-6 h-6" />
              </div>
              <div className="text-sm font-semibold text-slate-800 dark:text-neutral-100">
                点击选择或拖拽多张作文图片到此处（支持一次性上传整班作文）
              </div>
              <div className="text-xs text-slate-500 dark:text-neutral-400 flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <ImagePlus className="w-3.5 h-3.5" />
                  JPG / PNG / WebP，单张 ≤ 20MB
                </span>
                <span className="inline-flex items-center gap-1">
                  <Camera className="w-3.5 h-3.5" />
                  一张照片对应一篇作文
                </span>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 px-4 py-2.5 text-sm">
            {error}
          </div>
        )}
      </div>

      {/* Uploaded Grid */}
      {essays.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-700 dark:text-neutral-200">
              已上传作文列表（共 {essays.length} 篇）
            </h3>
            <span className="text-xs text-slate-500 dark:text-neutral-400">
              若照片横置，可点击右上角旋转按钮调整为正向阅读方向
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {essays.map((essay, idx) => (
              <div
                key={essay.id}
                className="bg-white dark:bg-neutral-800 rounded-xl border border-slate-200 dark:border-neutral-700 overflow-hidden shadow-xs flex flex-col"
              >
                <div className="relative aspect-[3/4] bg-slate-100 dark:bg-neutral-900 overflow-hidden">
                  <img
                    src={essay.thumb_url || essay.image_url}
                    alt={essay.student_label}
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-slate-900/70 text-white text-[11px] font-mono">
                    #{idx + 1}
                  </div>
                  <div className="absolute top-2 right-2 flex gap-1">
                    <button
                      type="button"
                      disabled={busyId === essay.id}
                      onClick={() => handleRotate(essay)}
                      className="p-1.5 rounded-lg bg-slate-900/70 hover:bg-slate-900 text-white transition"
                      title="顺时针旋转 90°"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${busyId === essay.id ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === essay.id}
                      onClick={() => handleDelete(essay)}
                      className="p-1.5 rounded-lg bg-rose-600/85 hover:bg-rose-700 text-white transition"
                      title="移除此照片"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="p-2.5 border-t border-slate-100 dark:border-neutral-700">
                  {editingId === essay.id ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        autoFocus
                        value={editingLabel}
                        onChange={(e) => setEditingLabel(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSaveLabel(essay)}
                        className="w-full text-xs border border-indigo-400 dark:border-indigo-500 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 rounded px-1.5 py-1 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveLabel(essay)}
                        className="p-1 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 rounded"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-slate-800 dark:text-neutral-100 truncate" title={essay.student_label}>
                        {essay.student_label}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(essay.id);
                          setEditingLabel(essay.student_label);
                        }}
                        className="p-1 text-slate-400 dark:text-neutral-500 hover:text-indigo-600 dark:hover:text-indigo-400 rounded shrink-0"
                        title="修改学生标识"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                  <div className="text-[11px] text-slate-400 dark:text-neutral-500 truncate mt-0.5">
                    {essay.status === 'human_graded'
                      ? `已人工标杆：${essay.total_score}分`
                      : essay.status === 'ai_graded'
                      ? `AI已批：${essay.total_score}分`
                      : `${essay.width}×${essay.height}`}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
