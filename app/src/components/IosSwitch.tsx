import React from 'react';

interface IosSwitchProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  tone?: 'green' | 'amber' | 'blue';
  onToggle: () => void;
}

export function IosSwitch({
  checked,
  disabled = false,
  label,
  tone = 'green',
  onToggle,
}: IosSwitchProps): React.ReactElement {
  const toneClass = checked
    ? tone === 'amber'
      ? 'ios-switch-amber'
      : tone === 'blue'
        ? 'ios-switch-blue'
        : 'ios-switch-on'
    : '';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`ios-switch ${toneClass}`}
      onClick={onToggle}
    >
      <span className="ios-switch-track">
        <span className="ios-switch-thumb" />
      </span>
    </button>
  );
}
