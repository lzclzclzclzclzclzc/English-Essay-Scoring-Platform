import React, { useEffect, useState } from 'react';

interface NumberInputProps {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  snapStep?: number;
  emptyFallback?: number;
  className?: string;
  placeholder?: string;
  'aria-label'?: string;
}

export const NumberInput: React.FC<NumberInputProps> = ({
  value,
  onChange,
  min,
  max,
  step = 1,
  snapStep,
  emptyFallback,
  className = '',
  placeholder,
  'aria-label': ariaLabel,
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => String(value));

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const clamp = (num: number): number => Math.min(max, Math.max(min, num));

  const snap = (num: number): number => {
    const clamped = clamp(num);
    if (!snapStep) return clamped;
    return clamp(Math.round(clamped / snapStep) * snapStep);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let raw = e.target.value;
    // Prevent stuck leading zero like "010" while preserving "0" and "0.5"
    raw = raw.replace(/^0+(\d)/, '$1');
    setDraft(raw);

    if (raw.trim() === '' || raw === '-' || raw.endsWith('.')) {
      return;
    }
    const parsed = Number(raw);
    if (!Number.isNaN(parsed)) {
      onChange(clamp(parsed));
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const trimmed = draft.trim();
    const parsed = trimmed === '' ? NaN : Number(trimmed);
    const finalVal = Number.isNaN(parsed)
      ? clamp(emptyFallback !== undefined ? emptyFallback : value)
      : snap(parsed);
    setDraft(String(finalVal));
    onChange(finalVal);
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => setFocused(true)}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
};
