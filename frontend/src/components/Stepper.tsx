import React from 'react';
import { Check, FileEdit, ImagePlus, Scale, Sparkles } from 'lucide-react';

export type WorkflowStep = 'prompt' | 'upload' | 'calibrate' | 'results';

interface StepperProps {
  currentStep: WorkflowStep;
  essayCount: number;
  humanCount: number;
  onSelectStep: (step: WorkflowStep) => void;
}

export const Stepper: React.FC<StepperProps> = ({
  currentStep,
  essayCount,
  humanCount,
  onSelectStep,
}) => {
  const steps: {
    id: WorkflowStep;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    enabled: boolean;
    done: boolean;
  }[] = [
    {
      id: 'prompt',
      title: '1. 输入作文题',
      subtitle: '题干与要点要求',
      icon: <FileEdit className="w-4 h-4" />,
      enabled: true,
      done: currentStep !== 'prompt',
    },
    {
      id: 'upload',
      title: '2. 上传作文照片',
      subtitle: `已传 ${essayCount} 篇`,
      icon: <ImagePlus className="w-4 h-4" />,
      enabled: true,
      done: essayCount > 0 && (currentStep === 'calibrate' || currentStep === 'results'),
    },
    {
      id: 'calibrate',
      title: '3. 人工随机批改',
      subtitle: `标杆 ${humanCount} 篇 (≥1)`,
      icon: <Scale className="w-4 h-4" />,
      enabled: essayCount > 0,
      done: humanCount >= 1 && currentStep === 'results',
    },
    {
      id: 'results',
      title: '4. AI 并行批改',
      subtitle: '批量评分与评语',
      icon: <Sparkles className="w-4 h-4" />,
      enabled: essayCount > 0 && humanCount >= 1,
      done: false,
    },
  ];

  return (
    <div className="bg-white dark:bg-neutral-800 border-b border-slate-200 dark:border-neutral-700 transition-colors duration-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {steps.map((s) => {
            const active = currentStep === s.id;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!s.enabled}
                onClick={() => s.enabled && onSelectStep(s.id)}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left transition ${
                  active
                    ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 text-indigo-900 dark:text-indigo-100 shadow-xs'
                    : s.enabled
                    ? 'bg-white dark:bg-neutral-800 border-slate-200 dark:border-neutral-700 hover:border-indigo-300 dark:hover:border-indigo-500 hover:bg-slate-50 dark:hover:bg-neutral-700/60 text-slate-700 dark:text-neutral-200 cursor-pointer'
                    : 'bg-slate-50 dark:bg-neutral-900/60 border-slate-200 dark:border-neutral-800 text-slate-400 dark:text-neutral-500 opacity-70 cursor-not-allowed'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : s.done
                      ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400'
                      : 'bg-slate-100 dark:bg-neutral-700 text-slate-500 dark:text-neutral-400'
                  }`}
                >
                  {s.done && !active ? <Check className="w-4 h-4" /> : s.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold truncate">{s.title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-neutral-400 truncate">{s.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
