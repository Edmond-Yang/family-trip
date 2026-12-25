export interface AppleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  id?: string;
  tone?: 'default' | 'danger';
  size?: 'md' | 'sm';
}

export function AppleSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  ariaLabelledBy,
  id,
  tone = 'default',
  size = 'md',
}: AppleSwitchProps) {
  const isSm = size === 'sm';
  const trackStyle = {
    width: isSm ? 38 : 44,
    height: isSm ? 22 : 26,
    background: checked
      ? tone === 'danger'
        ? 'var(--danger-fill, #dc2626)'
        : 'var(--switch-on, #1f9d4c)'
      : 'var(--switch-off, rgba(24, 34, 53, 0.28))',
    boxShadow: checked
      ? 'inset 0 0 0 1px rgba(0, 0, 0, 0.06)'
      : 'inset 0 0 0 1px var(--border, rgba(24, 34, 53, 0.22))',
  };
  const knobSize = isSm ? 18 : 22;
  const translateX = checked ? (isSm ? 18 : 20) : 2;
  const hitExpandCls = isSm
    ? "before:content-[''] before:absolute before:-inset-x-2 before:-inset-y-3"
    : "before:content-[''] before:absolute before:-inset-x-1.5 before:-inset-y-2.5";

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative ${hitExpandCls} inline-flex shrink-0 items-center rounded-full transition-colors duration-200 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-1 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed`}
      style={trackStyle}
    >
      <span
        className="inline-block rounded-full bg-white shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none"
        style={{
          width: knobSize,
          height: knobSize,
          transform: `translateX(${translateX}px)`,
        }}
      />
    </button>
  );
}
