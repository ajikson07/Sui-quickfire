import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  X,
} from 'lucide-react';

interface SurfacePanelProps {
  children: ReactNode;
  accent?: boolean;
  className?: string;
}

/**
 * Single-elevation primary container with subtle top specular hairline.
 */
export function SurfacePanel({
  children,
  accent = false,
  className = '',
}: SurfacePanelProps) {
  return (
    <section
      className={`rounded-3xl p-5 sm:p-8 ${
        accent ? 'qf-surface-accent' : 'qf-surface'
      } ${className}`}
    >
      {children}
    </section>
  );
}

interface PageHeaderProps {
  kickerIcon?: ReactNode;
  kickerText: string;
  kickerTone?: 'sui' | 'emerald' | 'amber' | 'indigo';
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

const KICKER_TONE_CLASS = {
  sui: 'text-[#60B4FF]',
  emerald: 'text-emerald-400',
  amber: 'text-amber-300',
  indigo: 'text-[#8E9BFF]',
};

export function PageHeader({
  kickerIcon,
  kickerText,
  kickerTone = 'sui',
  title,
  description,
  actions,
  className = '',
}: PageHeaderProps) {
  return (
    <div
      className={`flex flex-col md:flex-row md:items-end justify-between gap-5 border-b border-white/[0.08] pb-6 ${className}`}
    >
      <div className="min-w-0">
        <div
          className={`flex items-center gap-2 text-xs font-semibold tracking-wide ${KICKER_TONE_CLASS[kickerTone]}`}
        >
          {kickerIcon}
          <span className="truncate">{kickerText}</span>
        </div>
        <h1 className="mt-2 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-50 text-balance">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-2xl text-sm sm:text-[15px] text-slate-300/90 leading-relaxed">
            {description}
          </p>
        )}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}

export interface SegmentedTabOption<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  tone?: 'sui' | 'discord' | 'solid';
}

interface SegmentedTabsProps<T extends string> {
  ariaLabel: string;
  options: SegmentedTabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  fullWidth?: boolean;
  className?: string;
}

export function SegmentedTabs<T extends string>({
  ariaLabel,
  options,
  value,
  onChange,
  fullWidth = false,
  className = '',
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex rounded-xl border border-white/[0.09] bg-[#040915] p-1 gap-1 ${
        fullWidth ? 'w-full grid' : ''
      } ${className}`}
      style={
        fullWidth
          ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
          : undefined
      }
    >
      {options.map((opt) => {
        const selected = value === opt.id;
        let activeClass =
          'bg-[#4DA2FF]/20 text-sky-100 border border-[#4DA2FF]/45 shadow-[0_2px_10px_rgba(77,162,255,0.18)]';
        if (opt.tone === 'discord') {
          activeClass =
            'bg-[#5865F2]/25 text-indigo-100 border border-[#5865F2]/50 shadow-[0_2px_10px_rgba(88,101,242,0.2)]';
        } else if (opt.tone === 'solid') {
          activeClass = 'bg-[#4DA2FF] text-[#030712] border border-transparent';
        }

        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(opt.id)}
            className={`inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA2FF] ${
              selected
                ? activeClass
                : 'border border-transparent text-slate-400 hover:text-slate-100 hover:bg-white/[0.03]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface StatBarItem {
  label: string;
  value: string | number;
  sublabel?: string;
  valueClassName?: string;
}

interface StatBarProps {
  items: StatBarItem[];
  columnsClassName?: string;
  className?: string;
}

/**
 * Clean telemetry strip separating figures by crisp hairline dividers instead of nested boxes.
 */
export function StatBar({
  items,
  columnsClassName = 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6',
  className = '',
}: StatBarProps) {
  return (
    <div
      className={`rounded-2xl border border-white/[0.08] bg-[#040915]/85 overflow-hidden ${className}`}
    >
      <div
        className={`grid ${columnsClassName} divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]`}
      >
        {items.map((item) => (
          <div key={item.label} className="px-4 py-3.5 sm:py-4 min-w-0">
            <div className="text-[11px] font-medium text-slate-400 truncate">
              {item.label}
            </div>
            <div
              className={`mt-1 font-mono text-xl sm:text-2xl font-extrabold tabular-nums truncate ${
                item.valueClassName ?? 'text-slate-100'
              }`}
            >
              {item.value}
            </div>
            {item.sublabel && (
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums truncate">
                {item.sublabel}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

interface AlertBannerProps {
  tone: 'error' | 'warning' | 'success' | 'info';
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const ALERT_STYLES = {
  error: {
    wrap: 'border-rose-500/40 bg-rose-500/10 text-rose-100',
    icon: <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />,
    title: 'text-rose-100',
  },
  warning: {
    wrap: 'border-amber-400/35 bg-amber-500/10 text-amber-100',
    icon: <Clock className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />,
    title: 'text-amber-100',
  },
  success: {
    wrap: 'border-emerald-400/35 bg-emerald-500/10 text-emerald-100',
    icon: <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />,
    title: 'text-emerald-100',
  },
  info: {
    wrap: 'border-[#4DA2FF]/35 bg-[#4DA2FF]/10 text-sky-100',
    icon: <Info className="h-4 w-4 text-[#4DA2FF] shrink-0 mt-0.5" />,
    title: 'text-sky-100',
  },
};

export function AlertBanner({
  tone,
  title,
  children,
  action,
  onDismiss,
  className = '',
}: AlertBannerProps) {
  const style = ALERT_STYLES[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs sm:text-sm ${style.wrap} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        {style.icon}
        <div className="min-w-0 flex-1 leading-relaxed">
          {title && (
            <div className={`font-bold ${style.title}`}>{title}</div>
          )}
          <div>{children}</div>
        </div>
      </div>

      {(action || onDismiss) && (
        <div className="flex items-center gap-2 shrink-0">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss message"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-white/10 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`rounded-2xl border border-white/[0.08] bg-[#040915]/80 px-6 py-10 sm:py-12 text-center ${className}`}
    >
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#4DA2FF]/25 bg-[#0B1730] text-[#4DA2FF] shadow-[0_8px_24px_rgba(77,162,255,0.12)]">
        {icon}
      </div>
      <h3 className="mt-4 font-display text-lg sm:text-xl font-bold text-slate-100">
        {title}
      </h3>
      <p className="mt-2 mx-auto max-w-md text-xs sm:text-sm text-slate-400 leading-relaxed">
        {description}
      </p>
      {action && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {action}
        </div>
      )}
    </div>
  );
}

interface ModalShellProps {
  titleId: string;
  children: ReactNode;
  maxWidthClassName?: string;
}

export function ModalShell({
  titleId,
  children,
  maxWidthClassName = 'max-w-lg',
}: ModalShellProps) {
  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm"
    >
      <div
        className={`qf-animate-sheet relative w-full ${maxWidthClassName} rounded-t-3xl sm:rounded-3xl border border-white/[0.12] bg-gradient-to-b from-[#0A152C] to-[#050B18] p-5 sm:p-7 shadow-[0_24px_80px_rgba(0,0,0,0.75)] max-h-[92dvh] overflow-y-auto`}
      >
        <div
          aria-hidden="true"
          className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 sm:hidden"
        />
        {children}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}
