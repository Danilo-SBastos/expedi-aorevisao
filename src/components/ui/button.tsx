import * as React from 'react';
import { cn } from '../../lib/utils';

export type ButtonVariant = 'default' | 'outline' | 'secondary' | 'ghost' | 'warning';
export type ButtonSize = 'default' | 'sm' | 'pill';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  default: 'bg-primary text-on-primary hover:bg-primary-hover',
  outline:
    'border border-outline-strong bg-surface-card text-on-surface-muted hover:text-primary hover:border-primary',
  secondary: 'bg-surface-subtle text-on-surface-muted hover:text-on-surface hover:bg-outline/70',
  ghost: 'hover:bg-surface-subtle text-on-surface-muted hover:text-on-surface',
  warning:
    'bg-warning-container/80 text-on-warning-container border border-warning-border hover:bg-warning-container',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  default: 'px-4 py-2 rounded-lg text-[13px] min-h-[38px]',
  sm: 'px-2.5 py-1 rounded-lg text-[12px]',
  pill: 'px-3.5 py-1.5 rounded-full text-[12px] leading-4 min-h-[34px]',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 font-label font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap cursor-pointer',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = 'Button';
