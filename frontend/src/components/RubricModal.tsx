import React from 'react';
import { BookOpen, X } from 'lucide-react';
import type { RubricSpec } from '../types';

interface RubricModalProps {
  open: boolean;
  onClose: () => void;
  rubric: RubricSpec | null;
}

export const RubricModal: React.FC<RubricModalProps> = ({ open, onClose, rubric }) => {
  if (!open || !rubric) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-indigo-50/60">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-900">{rubric.title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-1.5">
            <div className="text-sm font-bold text-amber-900">核心阅卷与扣分原则</div>
            <ul className="text-xs sm:text-sm text-amber-800 space-y-1 list-disc list-inside">
              {rubric.rules.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>

          {rubric.dimensions.map((dim) => (
            <div key={dim.key} className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">{dim.name}</span>
                  <span className="ml-2 text-xs text-slate-500">核心考察：{dim.focus}</span>
                </div>
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                  满分 {dim.max_score} 分
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {dim.bands.map((b) => (
                  <div key={b.band} className="px-4 py-2.5 flex items-start gap-3 text-sm">
                    <span className="shrink-0 font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-2 py-0.5 text-xs">
                      {b.band}档 · {b.range}
                    </span>
                    <span className="text-slate-700 leading-relaxed">{b.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
