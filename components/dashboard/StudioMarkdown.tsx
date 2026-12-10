import { parseStudioInline, parseStudioMarkdown } from '@/lib/conversation-studio/markdown'
import { splitCitations, type StudioCitationSource } from '@/lib/conversation-studio/citations'
import type { StudioEvidenceTarget } from '@/lib/conversation-studio/types'

/** Turns a live reply's `[n]` markers into buttons that open the numbered source. */
export type StudioCitations = {
  sources: StudioCitationSource[]
  label: (number: number) => string
  onOpen: (trigger: HTMLButtonElement, target: StudioEvidenceTarget) => void
}

function CitedText({ text, citations }: { text: string; citations: StudioCitations }) {
  const byNumber = new Map(citations.sources.map(source => [source.number, source]))
  return <>{splitCitations(text, new Set(byNumber.keys())).map((piece, index) => {
    if (piece.kind === 'text') return <span key={index}>{piece.text}</span>
    const source = byNumber.get(piece.number)!
    return <button key={index} type="button" className="as-cite" aria-haspopup="dialog" aria-label={citations.label(piece.number)}
      onClick={event => citations.onOpen(event.currentTarget, source.target)}>[{piece.number}]</button>
  })}</>
}

function Inline({ text, citations }: { text: string; citations?: StudioCitations }) {
  return <>{parseStudioInline(text).map((token, index) => token.kind === 'strong'
    ? <strong key={index}>{token.text}</strong>
    : token.kind === 'em'
      ? <em key={index}>{token.text}</em>
      : token.kind === 'code'
        ? <code key={index} className="as-md-code">{token.text}</code>
        : token.kind === 'link'
          ? <a key={index} href={token.href} target="_blank" rel="noopener noreferrer" className="underline">{token.text}</a>
          : citations ? <CitedText key={index} text={token.text} citations={citations} /> : <span key={index}>{token.text}</span>)}</>
}

/**
 * Renders the safe Markdown subset as React nodes. Nothing is injected as HTML,
 * so a streamed answer can render every delta without an XSS surface.
 */
export function StudioMarkdown({ text, citations }: { text: string; citations?: StudioCitations }) {
  return <div className="as-md">
    {parseStudioMarkdown(text).map((block, index) => {
      if (block.kind === 'paragraph') return <p key={index} className="as-md-paragraph">{block.lines.map((line, lineIndex) => <span key={lineIndex}>{lineIndex > 0 && <br />}<Inline text={line} citations={citations} /></span>)}</p>
      if (block.kind === 'heading') return block.level === 3
        ? <h3 key={index} className="as-md-heading"><Inline text={block.text} citations={citations} /></h3>
        : <h4 key={index} className="as-md-heading"><Inline text={block.text} citations={citations} /></h4>
      if (block.kind === 'list') {
        const items = block.items.map((item, itemIndex) => <li key={itemIndex}><Inline text={item} citations={citations} /></li>)
        return block.ordered
          ? <ol key={index} className="as-md-list list-decimal">{items}</ol>
          : <ul key={index} className="as-md-list list-disc">{items}</ul>
      }
      if (block.kind === 'quote') return <blockquote key={index} className="as-md-quote">{block.lines.map((line, lineIndex) => <span key={lineIndex}>{lineIndex > 0 && <br />}<Inline text={line} citations={citations} /></span>)}</blockquote>
      return <pre key={index} className="as-md-pre"><code>{block.text}</code></pre>
    })}
  </div>
}
