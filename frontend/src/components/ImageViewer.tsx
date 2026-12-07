import React, { useState } from 'react';
import { Maximize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';

interface ImageViewerProps {
  src: string;
  alt: string;
  onRotate?: () => Promise<void> | void;
  rotating?: boolean;
  heightClass?: string;
}

export const ImageViewer: React.FC<ImageViewerProps> = ({
  src,
  alt,
  onRotate,
  rotating = false,
  heightClass = 'h-[520px]',
}) => {
  const [zoom, setZoom] = useState(1);

  return (
    <div className="flex flex-col rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-900 dark:bg-neutral-950 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 bg-slate-800 dark:bg-neutral-800 text-slate-200 dark:text-neutral-200 text-xs">
        <div className="truncate font-medium max-w-[45%]">{alt}</div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="p-1.5 rounded-lg hover:bg-slate-700 dark:hover:bg-neutral-700 transition"
            title="缩小"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="w-11 text-center font-mono">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            className="p-1.5 rounded-lg hover:bg-slate-700 dark:hover:bg-neutral-700 transition"
            title="放大"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="p-1.5 rounded-lg hover:bg-slate-700 dark:hover:bg-neutral-700 transition"
            title="适应窗口"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          {onRotate && (
            <button
              type="button"
              onClick={onRotate}
              disabled={rotating}
              className="ml-1 px-2.5 py-1 rounded-lg bg-slate-700 dark:bg-neutral-700 hover:bg-slate-600 dark:hover:bg-neutral-600 inline-flex items-center gap-1 disabled:opacity-50"
              title="顺时针旋转 90°（同步更新AI识图方向）"
            >
              <RotateCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
              旋转
            </button>
          )}
        </div>
      </div>

      <div className={`${heightClass} overflow-auto bg-slate-950 dark:bg-neutral-950 flex items-start justify-center p-3`}>
        <img
          src={src}
          alt={alt}
          style={{
            width: zoom === 1 ? '100%' : `${zoom * 100}%`,
            maxWidth: zoom === 1 ? '100%' : 'none',
          }}
          className="object-contain rounded shadow-lg select-none transition-all duration-150"
        />
      </div>
    </div>
  );
};
