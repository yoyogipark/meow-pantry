// 加减按钮（css/controls.css 的 .stepper-btn），全 App 只用这一个。data- 属性原样写到按钮上。

import type { ButtonHTMLAttributes } from 'react';

export function StepButton({ plus = false, label, ...rest }: { plus?: boolean; label: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className' | 'children'>) {
  return (
    <button type="button" className="stepper-btn" aria-label={label} {...rest}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d={plus ? 'M5 12h14M12 5v14' : 'M5 12h14'} /></svg>
    </button>
  );
}
