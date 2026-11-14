import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Checkbox } from './checkbox';
import { Input } from './input';
import { Label } from './label';
import { Select as SelectRoot, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { Switch } from './switch';
import { Tabs, TabsList, TabsTrigger } from './tabs';
import { Textarea } from './textarea';

export function Field({
  label,
  hint,
  children,
  className,
  required = false,
}: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  required?: boolean;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      {label ? (
        <Label>
          {label}
          {required ? <span className="ml-0.5 text-destructive">*</span> : null}
        </Label>
      ) : null}
      {children}
      {hint ? <p className="text-meta text-muted-foreground/90">{hint}</p> : null}
    </div>
  );
}

interface OptionLike {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

function collectOptions(children: React.ReactNode, acc: OptionLike[] = []): OptionLike[] {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      collectOptions((child.props as { children?: React.ReactNode }).children, acc);
      return;
    }
    if (child.type === 'option') {
      const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
      acc.push({
        value: String(props.value ?? ''),
        label: props.children,
        disabled: props.disabled,
      });
      return;
    }
    const props = child.props as { children?: React.ReactNode } | null;
    if (props && typeof props === 'object' && 'children' in props) {
      collectOptions(props.children, acc);
    }
  });
  return acc;
}

/** 兼容现有 `<option>` 用法的 shadcn Select。 */
export function Select({
  className,
  children,
  value,
  onChange,
  disabled,
  ...props
}: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> & {
  value?: string | number;
  onChange?: (event: { target: { value: string } }) => void;
  children?: React.ReactNode;
}) {
  const options = collectOptions(children);
  const stringValue = value === undefined ? undefined : String(value);
  const radixValue = stringValue === '' ? '__all__' : stringValue;
  const selectedLabel = options.find((option) => option.value === stringValue)?.label;
  return (
    <SelectRoot
      value={radixValue || undefined}
      onValueChange={(next) => onChange?.({ target: { value: next === '__all__' ? '' : next } })}
      disabled={disabled}
      {...(props as object)}
    >
      <SelectTrigger className={cn('h-9', className)} aria-label={props['aria-label']}>
        <SelectValue placeholder={selectedLabel ?? '请选择'}>{selectedLabel}</SelectValue>
        <ChevronDown className="hidden" />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem
            key={option.value || '__all__'}
            value={option.value === '' ? '__all__' : option.value}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </SelectRoot>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  size = 'md',
}: {
  value: T;
  options: { value: T; label: React.ReactNode; hint?: React.ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as T)} className={className}>
      <TabsList className="flex h-auto w-full gap-1 rounded-lg border border-border bg-card p-1">
        {options.map((option) => (
          <TabsTrigger
            key={option.value}
            value={option.value}
            className={cn(
              'flex-1 flex-col gap-0 rounded-md px-2 py-1 leading-tight text-muted-foreground transition-colors after:hidden data-[state=active]:bg-ink data-[state=active]:font-medium data-[state=active]:text-white',
              size === 'sm' ? 'min-h-7 px-2 py-1 text-meta' : 'min-h-8 px-2.5 py-1.5 text-label',
            )}
          >
            <span>{option.label}</span>
            {option.hint ? (
              <span className="text-meta font-normal text-muted-foreground">{option.hint}</span>
            ) : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

export function CheckRow({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
}) {
  const id = React.useId();
  return (
    <div
      className={cn(
        'flex cursor-pointer items-start gap-2.5 rounded-md px-1 py-2 transition-colors duration-150 hover:bg-muted/60',
        disabled && 'pointer-events-none opacity-50',
      )}
      onClick={() => onChange(!checked)}
    >
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
        onClick={(event) => event.stopPropagation()}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1">
        <div className="text-label text-foreground">{label}</div>
        {description ? (
          <div className="text-meta text-muted-foreground/90">{description}</div>
        ) : null}
      </div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-label">{label}</div>
        {description ? <div className="text-meta text-muted-foreground/90">{description}</div> : null}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={typeof label === 'string' ? label : '开关'} />
    </div>
  );
}

export { Input, Textarea };
