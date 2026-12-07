import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RotateCcw,
  Server,
  Sliders,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { UserSettings } from '../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (settings: UserSettings) => void;
}

const EFFORT_LABELS: Record<string, string> = {
  none: '关闭思考 (none)',
  minimal: '极低 (minimal)',
  low: '低 (low)',
  medium: '中 (medium)',
  high: '高 (high)',
  max: '最大 (max)',
  ultra: '极限 (ultra)',
};

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose, onSaved }) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showKey, setShowKey] = useState(false);

  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [maskedKey, setMaskedKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [clearKey, setClearKey] = useState(false);
  const [model, setModel] = useState('deepseek-flash');
  const [concurrency, setConcurrency] = useState(5);
  const [requestTimeout, setRequestTimeout] = useState(600);
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [availableEfforts, setAvailableEfforts] = useState<string[]>([]);
  const [testedOnce, setTestedOnce] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setApiKeyInput('');
    setClearKey(false);
    setTestedOnce(false);
    setLoading(true);
    api
      .getSettings()
      .then((s) => {
        setBaseUrl(s.base_url || 'https://api.deepseek.com');
        setMaskedKey(s.masked_api_key);
        setHasApiKey(s.has_api_key);
        setModel(s.model || 'deepseek-flash');
        setConcurrency(s.concurrency || 5);
        setRequestTimeout(s.request_timeout || 600);
        setReasoningEffort(s.reasoning_effort || '');
        setAvailableEfforts(s.available_reasoning_efforts || []);
      })
      .catch((err) => {
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : '加载配置失败' });
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const handleResetDefaults = () => {
    setBaseUrl('https://api.deepseek.com');
    setModel('deepseek-flash');
    setConcurrency(5);
    setRequestTimeout(600);
    setReasoningEffort('');
    setFeedback({
      type: 'ok',
      text: '已填入 DeepSeek 默认接口与 deepseek-flash（V4.1-Flash-1017）默认参数，请点击保存。',
    });
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await api.testConnection({
        base_url: baseUrl.trim() || 'https://api.deepseek.com',
        api_key: apiKeyInput.trim() || undefined,
        model: model.trim() || 'deepseek-flash',
      });
      setTestedOnce(true);
      if (res.ok) {
        const detected = res.supported_reasoning_efforts || [];
        setAvailableEfforts(detected);
        if (reasoningEffort && !detected.includes(reasoningEffort)) {
          setReasoningEffort('');
        }
      }
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : '连接测试异常' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    const clampedConcurrency = Math.min(30, Math.max(1, Math.round(concurrency || 5)));
    const clampedTimeout = Math.min(3600, Math.max(30, Math.round(requestTimeout || 600)));
    setConcurrency(clampedConcurrency);
    setRequestTimeout(clampedTimeout);

    try {
      const res = await api.updateSettings({
        base_url: baseUrl.trim() || 'https://api.deepseek.com',
        api_key: apiKeyInput.trim() || undefined,
        clear_api_key: clearKey,
        model: model.trim() || 'deepseek-flash',
        concurrency: clampedConcurrency,
        request_timeout: clampedTimeout,
        reasoning_effort: reasoningEffort,
        available_reasoning_efforts: availableEfforts,
      });
      setHasApiKey(res.has_api_key);
      setMaskedKey(res.masked_api_key);
      setApiKeyInput('');
      setClearKey(false);
      onSaved(res);
      setFeedback({ type: 'ok', text: '模型与 API 配置已保存！' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const timeoutMinutes = (Math.max(30, requestTimeout || 600) / 60).toFixed(1).replace(/\.0$/, '');

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70 shrink-0">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-900">多模态模型与 API 配置</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="p-12 flex items-center justify-center text-slate-500 gap-2">
            <Loader2 className="w-5 h-5 animate-spin" />
            加载当前配置中...
          </div>
        ) : (
          <form onSubmit={handleSave} className="p-6 space-y-5 overflow-y-auto">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                  <Server className="w-4 h-4 text-slate-400" />
                  Base URL（接口地址）
                </label>
                <button
                  type="button"
                  onClick={handleResetDefaults}
                  className="text-xs text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1 font-medium cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  恢复默认 DeepSeek
                </button>
              </div>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.deepseek.com"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                默认使用 DeepSeek 官方接口 <code className="bg-slate-100 px-1 rounded">https://api.deepseek.com</code>，也可修改为兼容 OpenAI 格式的中转或私有部署地址。
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-slate-400" />
                  API Key
                </label>
                {hasApiKey && !clearKey && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono">
                    已配置: {maskedKey}
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => {
                    setApiKeyInput(e.target.value);
                    if (e.target.value) setClearKey(false);
                  }}
                  placeholder={hasApiKey ? '留空表示保留当前已保存的 API Key，或输入新 Key 覆盖' : '请输入 sk-...'}
                  className="w-full rounded-xl border border-slate-300 pl-3.5 pr-10 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700"
                  title={showKey ? '隐藏' : '显示'}
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {hasApiKey && (
                <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-500 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearKey}
                    onChange={(e) => setClearKey(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  清空已保存的 API Key
                </label>
              )}
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  多模态模型名称
                </label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="deepseek-flash"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 outline-none"
                />
                <p className="mt-1 text-xs text-slate-500">
                  DeepSeek-V4.1-Flash-1017 对应 <code className="bg-slate-100 px-1 rounded">deepseek-flash</code>
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  并发数（1–30）
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  value={concurrency}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setConcurrency(Number.isNaN(v) ? 1 : Math.min(30, Math.max(0, v)));
                  }}
                  onBlur={() => setConcurrency((c) => Math.min(30, Math.max(1, Math.round(c || 5))))}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 outline-none"
                />
                <p className="mt-1 text-xs text-slate-500">同时批改的作文数量，最高 30</p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  单篇超时（秒）
                </label>
                <input
                  type="number"
                  min={30}
                  max={3600}
                  step={30}
                  value={requestTimeout}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setRequestTimeout(Number.isNaN(v) ? 600 : v);
                  }}
                  onBlur={() => setRequestTimeout((t) => Math.min(3600, Math.max(30, Math.round(t || 600))))}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 outline-none"
                />
                <p className="mt-1 text-xs text-slate-500">
                  约 {timeoutMinutes} 分钟（默认 600 秒，不设 max_tokens 上限）
                </p>
              </div>
            </div>

            {/* Reasoning Effort Section */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                  <Brain className="w-4 h-4 text-indigo-600" />
                  推理等级（Reasoning Effort）
                </label>
                <span className="text-xs text-slate-500">
                  {availableEfforts.length > 0
                    ? `已探测到 ${availableEfforts.length} 个可选等级`
                    : testedOnce
                    ? '当前模型未检测到可选推理等级'
                    : '点击“测试连通性”自动获取可选等级'}
                </span>
              </div>

              {availableEfforts.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setReasoningEffort('')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                      reasoningEffort === ''
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400'
                    }`}
                  >
                    模型默认（不指定）
                  </button>
                  {availableEfforts.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setReasoningEffort(lvl)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                        reasoningEffort === lvl
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      {EFFORT_LABELS[lvl] || lvl}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {testedOnce
                    ? '当前模型不支持或未暴露 reasoning_effort 参数，批改时将按模型默认方式运行。'
                    : '尚未探测模型推理等级。点击下方“测试连通性”，系统会自动检测当前模型支持的推理档位并展示在此供您选择。'}
                </p>
              )}
            </div>

            {feedback && (
              <div
                className={`flex items-start gap-2 rounded-xl px-3.5 py-3 text-sm border ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {feedback.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                )}
                <span className="break-all">{feedback.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {testing && <Loader2 className="w-4 h-4 animate-spin" />}
                测试连通性并获取推理等级
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 text-sm font-medium cursor-pointer"
                >
                  关闭
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  保存配置
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
