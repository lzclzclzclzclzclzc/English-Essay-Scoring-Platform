import React, { useState } from 'react';
import { BookOpenCheck, Lock, UserCheck, UserPlus, Sparkles, Wifi } from 'lucide-react';
import { api } from '../api';
import type { User } from '../types';
import { ThemeToggle, type Theme } from './ThemeToggle';

interface AuthPageProps {
  onSuccess: (user: User) => void;
  lanUrls: string[];
  theme: Theme;
  onToggleTheme: () => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({ onSuccess, lanUrls, theme, onToggleTheme }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(username, password)
          : await api.register(username, password, displayName || undefined);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 dark:from-neutral-900 dark:via-neutral-900 dark:to-neutral-800 flex flex-col justify-center px-4 py-10">
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </div>
      <div className="max-w-5xl w-full mx-auto grid md:grid-cols-2 gap-8 items-center">
        {/* Left Branding Panel */}
        <div className="text-white space-y-6 px-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium">
            <Sparkles className="w-3.5 h-3.5" />
            DeepSeek-V4.1-Flash-1017 多模态引擎驱动
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-indigo-500 flex items-center justify-center shadow-lg shadow-indigo-500/30">
                <BookOpenCheck className="w-6 h-6 text-white" />
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                上海高考英语作文智能批改平台
              </h1>
            </div>
            <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
              严格参照<span className="text-white font-semibold">上海高考英语 25 分制评分标准</span>
              （内容 10 分 · 语言 10 分 · 组织结构 5 分），结合教师人工随机标杆批改与多模态大模型并行推理，实现手写作文拍照即批、尺度一致、精细点评。
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs sm:text-sm">
            <div className="rounded-xl bg-white/5 border border-white/10 p-3.5">
              <div className="font-semibold text-indigo-200 mb-1">1. 人工校准定标尺</div>
              <div className="text-slate-400">随机抽批至少 1 篇作文，随时由教师决定何时切换至 AI 并行批改。</div>
            </div>
            <div className="rounded-xl bg-white/5 border border-white/10 p-3.5">
              <div className="font-semibold text-indigo-200 mb-1">2. 多账号独立空间</div>
              <div className="text-slate-400">每位教师拥有独立的批改任务、学生照片数据与个人 API 配置。</div>
            </div>
          </div>

          {lanUrls.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/25 px-4 py-3 text-xs text-emerald-200">
              <Wifi className="w-4 h-4 mt-0.5 shrink-0 text-emerald-400" />
              <div>
                <div className="font-medium text-emerald-100">局域网访问已就绪</div>
                <div className="mt-0.5 text-emerald-300/90 break-all">
                  同网段手机 / 平板 / 电脑可访问：{lanUrls.join(' 、 ')}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Auth Card */}
        <div className="bg-white dark:bg-neutral-800 rounded-2xl shadow-2xl p-6 sm:p-8 border border-slate-100 dark:border-neutral-700">
          <div className="flex rounded-xl bg-slate-100 dark:bg-neutral-900 p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-semibold rounded-lg transition ${
                mode === 'login'
                  ? 'bg-white dark:bg-neutral-800 text-indigo-700 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
              }`}
            >
              <UserCheck className="w-4 h-4" />
              账号登录
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-semibold rounded-lg transition ${
                mode === 'register'
                  ? 'bg-white dark:bg-neutral-800 text-indigo-700 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-200'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              注册新账号
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1.5">用户名</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={40}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入账号名（如 teacher_wang）"
                className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
              />
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1.5">
                  教师称呼 / 显示名称 <span className="text-slate-400 dark:text-neutral-500 font-normal">(可选)</span>
                </label>
                <input
                  type="text"
                  maxLength={50}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例如：王老师"
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1.5">密码</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 dark:text-neutral-500 absolute left-3.5 top-3" />
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? '请设置至少 6 位密码' : '请输入登录密码'}
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 pl-10 pr-3.5 py-2.5 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 px-3.5 py-2.5 text-sm">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl shadow-md shadow-indigo-600/20 transition cursor-pointer"
            >
              {loading ? '处理中...' : mode === 'login' ? '立即登录' : '注册并进入平台'}
            </button>
          </form>

          <p className="mt-5 text-xs text-slate-500 dark:text-neutral-400 text-center">
            {mode === 'login'
              ? '首次使用？点击上方“注册新账号”即可创建教师专属工作区。'
              : '注册后可在右上角“模型配置”设置 DeepSeek Base URL 与 API Key。'}
          </p>
        </div>
      </div>
    </div>
  );
};
