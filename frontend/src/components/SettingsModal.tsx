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
  RefreshCw,
  RotateCcw,
  Server,
  Sliders,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { BalanceResponse, UserSettings } from '../types';
import { NumberInput } from './NumberInput';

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

  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceInfo, setBalanceInfo] = useState<BalanceResponse | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fetchBalance = async (overrideBaseUrl?: string, overrideKey?: string) => {
    setBalanceLoading(true);
    try {
      const res = await api.getBalance({
        base_url: overrideBaseUrl,
        api_key: overrideKey,
      });
      setBalanceInfo(res);
    } catch {
      setBalanceInfo(null);
    } finally {
      setBalanceLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setApiKeyInput('');
    setClearKey(false);
    setTestedOnce(false);
    setBalanceInfo(null);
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
        if (s.has_api_key) {
          void fetchBalance(s.base_url || 'https://api.deepseek.com');
        }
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
        void fetchBalance(baseUrl.trim() || 'https://api.deepseek.com', apiKeyInput.trim() || undefined);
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
      if (res.has_api_key) {
        void fetchBalance(res.base_url);
      } else {
        setBalanceInfo(null);
      }
      setFeedback({ type: 'ok', text: '模型与 API 配置已保存！' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const timeoutMinutes = (Math.max(30, requestTimeout || 600) / 60).toFixed(1).replace(/\.0$/, '');

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-neutral-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-neutral-700 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-neutral-700 bg-slate-50/70 dark:bg-neutral-900/70 shrink-0">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-neutral-100">多模态模型与 API 配置</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 dark:text-neutral-400 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-200/60 dark:hover:bg-neutral-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="p-12 flex items-center justify-center text-slate-500 dark:text-neutral-400 gap-2">
            <Loader2 className="w-5 h-5 animate-spin" />
            加载当前配置中...
          </div>
        ) : (
          <form onSubmit={handleSave} className="p-6 space-y-5 overflow-y-auto">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-semibold text-slate-700 dark:text-neutral-200 flex items-center gap-1.5">
                  <Server className="w-4 h-4 text-slate-400 dark:text-neutral-500" />
                  Base URL（接口地址）
                </label>
                <button
                  type="button"
                  onClick={handleResetDefaults}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 inline-flex items-center gap-1 font-medium cursor-pointer"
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
                className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-neutral-400">
                默认使用 DeepSeek 官方接口 <code className="bg-slate-100 dark:bg-neutral-700 dark:text-neutral-200 px-1 rounded">https://api.deepseek.com</code>，也可修改为兼容 OpenAI 格式的中转或私有部署地址。
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-semibold text-slate-700 dark:text-neutral-200 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-slate-400 dark:text-neutral-500" />
                  API Key
                </label>
                {hasApiKey && !clearKey && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-mono">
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
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 pl-3.5 pr-10 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-3 top-2.5 text-slate-400 dark:text-neutral-500 hover:text-slate-700 dark:hover:text-neutral-200"
                  title={showKey ? '隐藏' : '显示'}
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {hasApiKey && (
                <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-neutral-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearKey}
                    onChange={(e) => setClearKey(e.target.checked)}
                    className="rounded border-slate-300 dark:border-neutral-600"
                  />
                  清空已保存的 API Key
                </label>
              )}
            </div>

            {/* Account Balance Display */}
            <div className="rounded-xl bg-slate-50 dark:bg-neutral-900/70 border border-slate-200 dark:border-neutral-700 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Wallet className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-700 dark:text-neutral-200 flex items-center gap-2">
                    <span>账户余额</span>
                    {balanceInfo?.ok && (
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full border font-semibold ${
                          balanceInfo.is_available
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                            : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                        }`}
                      >
                        {balanceInfo.is_available ? '余额可用' : '余额不足'}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600 dark:text-neutral-300">
                    {balanceLoading ? (
                      <span className="inline-flex items-center gap-1 text-slate-500 dark:text-neutral-400">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        查询余额中...
                      </span>
                    ) : !hasApiKey && !apiKeyInput.trim() ? (
                      <span className="text-slate-400 dark:text-neutral-500">配置 API Key 后可查询当前账户余额</span>
                    ) : balanceInfo?.ok && balanceInfo.balances.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        {balanceInfo.balances.map((b) => (
                          <span key={b.currency} className="inline-flex items-baseline gap-1.5">
                            <span className="text-sm font-extrabold text-slate-900 dark:text-neutral-100 font-mono">
                              {b.currency === 'CNY' ? '¥' : b.currency === 'USD' ? '$' : ''}
                              {b.total_balance} {b.currency}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                              （充值 {b.topped_up_balance} · 赠送 {b.granted_balance}）
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : balanceInfo ? (
                      <span className="text-slate-500 dark:text-neutral-400">{balanceInfo.message}</span>
                    ) : (
                      <span className="text-slate-400 dark:text-neutral-500">点击右侧按钮查询余额</span>
                    )}
                  </div>
                </div>
              </div>

              {(hasApiKey || apiKeyInput.trim()) && !clearKey && (
                <button
                  type="button"
                  disabled={balanceLoading}
                  onClick={() =>
                    void fetchBalance(baseUrl.trim() || 'https://api.deepseek.com', apiKeyInput.trim() || undefined)
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-700 text-xs font-medium text-slate-700 dark:text-neutral-200 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${balanceLoading ? 'animate-spin' : ''}`} />
                  刷新余额
                </button>
              )}
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 dark:text-neutral-200 mb-1.5">
                  多模态模型名称
                </label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="deepseek-flash"
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 dark:placeholder:text-neutral-500 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                />
                <p className="mt-1 text-xs text-slate-500 dark:text-neutral-400">
                  DeepSeek-V4.1-Flash-1017 对应 <code className="bg-slate-100 dark:bg-neutral-700 dark:text-neutral-200 px-1 rounded">deepseek-flash</code>
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 dark:text-neutral-200 mb-1.5">
                  并发数（1–30）
                </label>
                <NumberInput
                  min={1}
                  max={30}
                  step={1}
                  snapStep={1}
                  emptyFallback={5}
                  value={concurrency}
                  onChange={setConcurrency}
                  aria-label="并发数"
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                />
                <p className="mt-1 text-xs text-slate-500 dark:text-neutral-400">同时批改的作文数量，最高 30</p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 dark:text-neutral-200 mb-1.5 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-neutral-500" />
                  单篇超时（秒）
                </label>
                <NumberInput
                  min={30}
                  max={3600}
                  step={30}
                  snapStep={1}
                  emptyFallback={600}
                  value={requestTimeout}
                  onChange={setRequestTimeout}
                  aria-label="单篇超时"
                  className="w-full rounded-xl border border-slate-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-slate-900 dark:text-neutral-100 px-3.5 py-2.5 text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:focus:ring-indigo-900 outline-none"
                />
                <p className="mt-1 text-xs text-slate-500 dark:text-neutral-400">
                  约 {timeoutMinutes} 分钟（默认 600 秒，不设 max_tokens 上限）
                </p>
              </div>
            </div>

            {/* Reasoning Effort Section */}
            <div className="rounded-xl bg-slate-50 dark:bg-neutral-900/70 border border-slate-200 dark:border-neutral-700 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-sm font-semibold text-slate-800 dark:text-neutral-100 flex items-center gap-1.5">
                  <Brain className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  推理等级（Reasoning Effort）
                </label>
                <span className="text-xs text-slate-500 dark:text-neutral-400">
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
                        : 'bg-white dark:bg-neutral-800 text-slate-700 dark:text-neutral-200 border-slate-300 dark:border-neutral-600 hover:border-indigo-400 dark:hover:border-indigo-500'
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
                          : 'bg-white dark:bg-neutral-800 text-slate-700 dark:text-neutral-200 border-slate-300 dark:border-neutral-600 hover:border-indigo-400 dark:hover:border-indigo-500'
                      }`}
                    >
                      {EFFORT_LABELS[lvl] || lvl}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-neutral-400">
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
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-300'
                    : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300'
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-neutral-700">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-neutral-600 text-slate-700 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-700 text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {testing && <Loader2 className="w-4 h-4 animate-spin" />}
                测试连通性并获取推理等级
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-700 text-sm font-medium cursor-pointer"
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
