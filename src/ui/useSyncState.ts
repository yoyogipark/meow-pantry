import { useState } from 'react';
import { flushSync } from 'react-dom';

/** 改了立即更新页面：接着要量尺寸、移焦点，或者在浏览器自己的事件里改状态时用。 */
export function useSyncState<Type>(initial: Type): [Type, (next: Type) => void] {
  const [value, setValue] = useState(initial);
  return [value, next => flushSync(() => setValue(next))];
}
