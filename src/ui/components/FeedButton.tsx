// 「记喂食」小按钮。

export function FeedButton({ itemId, flavorId, label, onFeed }:
  { itemId: string; flavorId?: string; label?: string; onFeed(itemId: string, flavorId?: string): void }) {
  return (
    <button type="button" className="btn-feed btn-feed--compact" aria-label={label} data-priority-feed={itemId}
      data-priority-flavor={flavorId} onClick={() => onFeed(itemId, flavorId)}>
      <span className="btn-feed__content">
        <svg className="btn-feed__icon" width="16" height="16" aria-hidden="true"><use href="#feed-paw" /></svg><span>记喂食</span>
      </span>
    </button>
  );
}
