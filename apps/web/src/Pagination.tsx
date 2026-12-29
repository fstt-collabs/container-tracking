import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'

// Slice only after filtering and ordering, so page boundaries never hide matches.
export function usePages<T>(items: T[], size: number, scope: string) {
  const [position, setPosition] = useState({ scope, page: 1 })
  const pages = Math.max(1, Math.ceil(items.length / size))
  const page = scope === position.scope ? Math.min(pages, position.page) : 1
  if (scope !== position.scope || page !== position.page) setPosition({ scope, page })
  const start = (page - 1) * size
  const top = useRef<HTMLDivElement>(null)
  function go(next: number) {
    setPosition({ scope, page: next })
    requestAnimationFrame(() => {
      top.current?.focus({ preventScroll: true })
      top.current?.scrollIntoView({ block: 'start' })
    })
  }
  return {
    items: items.slice(start, start + size),
    anchor: { ref: top, tabIndex: -1, 'data-page-start': true },
    controls: { page, pages, go, total: items.length, from: start + 1, to: Math.min(start + size, items.length) },
  }
}

export function Pagination({ label, controls }: {
  label: string; controls: ReturnType<typeof usePages>['controls']
}) {
  const { page, pages, go, total, from, to } = controls
  if (pages < 2) return null
  return <div className="pager" role="navigation" aria-label={`${label} pages`}>
    <span aria-live="polite" aria-atomic="true">{from}–{to} of {total}</span>
    <div>
      {pages > 3 && <button aria-label="First page" disabled={page === 1} onClick={() => go(1)}><ChevronsLeft/></button>}
      <button aria-label="Previous page" disabled={page === 1} onClick={() => go(page - 1)}><ChevronLeft/></button>
      <strong>Page {page} of {pages}</strong>
      <button aria-label="Next page" disabled={page === pages} onClick={() => go(page + 1)}><ChevronRight/></button>
      {pages > 3 && <button aria-label="Last page" disabled={page === pages} onClick={() => go(pages)}><ChevronsRight/></button>}
    </div>
  </div>
}
