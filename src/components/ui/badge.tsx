import * as React from 'react';
import { cn } from '../../lib/utils';

export type BadgeVariant =
  | 'default'
  | 'secondary'
  | 'primary'
  | 'success'
  | 'warning'
  | 'destructive'
  | 'outline';

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  default: 'bg-surface-subtle text-on-surface-muted border-transparent',
  secondary: 'bg-surface-subtle text-on-surface-muted border-outline',
  primary: 'bg-primary-container text-on-primary-container border-primary/20',
  success: 'bg-success-container text-on-success-container border-success-border/60',
  warning: 'bg-warning-container/85 text-on-warning-container border-warning-border',
  destructive: 'bg-error-container text-on-error-container border-error-border',
  outline: 'bg-transparent text-on-surface border-outline-strong',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-label text-[12px] leading-4 font-semibold transition-colors whitespace-nowrap',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
    />
  );
}
