export default function KanshanButton({ onClick, period = false, compact = false }: {
  onClick: () => void
  period?: boolean
  compact?: boolean
}) {
  return (
    <button type="button" className={compact ? 'kanshan-action link-control' : 'kanshan-action btn blue'} onClick={onClick}>
      <img src="/kanshan-2d-avatar.png" width={18} height={18} alt="" draggable={false} />
      {period ? '问问看山 · 聊聊这一时期' : '问问看山'}
    </button>
  )
}
