/**
 * Saved AI answers and scraped pages arrive as Markdown. Studio quotes them as short,
 * often clipped excerpts, where rendering Markdown would break on a cut-off marker, so
 * the syntax is removed instead and the words are kept. Pure and server-safe.
 */
export function plainExcerpt(source: string): string {
  return source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    // Table separator rows (|---|:---:|) carry no words.
    .filter(line => !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line))
    .map(line => line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s{0,3}>\s?/, '')
      // A table row reads as its cells separated by a middle dot.
      .replace(/^\s*\|(.*)\|\s*$/, (_, cells: string) => cells.split('|').map(cell => cell.trim()).filter(Boolean).join(' · ')))
    .join('\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/~~(?=\S)([^~\n]*?\S)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    // Markers left unpaired by clipping.
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
