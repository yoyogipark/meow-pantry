// 把一个 React 页面放进 index.html 里的容器。返回的函数每次调用都立即更新页面，旧代码可以接着读新的内容。

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { EmptyNote } from './components/EmptyNote';

/** React 遇到没处理的错误会把整页清空；这里改为显示说明，其他页面不受影响。 */
class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(error: Error, info: ErrorInfo) { console.error('[Meow Pantry] 页面显示出错', error, info.componentStack); }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="ios-card empty-state" role="alert">
        <EmptyNote>这一页暂时显示不出来。数据还在本机，没有改动。</EmptyNote>
        <button type="button" className="ios-btn ios-btn-secondary" onClick={() => location.reload()}>重新打开</button>
      </div>
    );
  }
}

export function pageMounter(containerId: string): (page: ReactNode) => void {
  let root: Root | null = null;
  return page => {
    root ??= createRoot(document.getElementById(containerId)!);
    flushSync(() => root!.render(<PageErrorBoundary>{page}</PageErrorBoundary>));
  };
}
