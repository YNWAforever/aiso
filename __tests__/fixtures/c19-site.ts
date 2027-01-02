export const C19_ORIGIN = 'https://example.com'
export const C19_TOPICS = ['orchids', 'beekeeping', 'ceramics']
export const C19_URLS = C19_TOPICS.flatMap(topic => ['handbook', 'tutorial']
  .map(page => `${C19_ORIGIN}/${topic}/${page}`))
export const C19_HOMEPAGE = `<h1>Example</h1>${C19_URLS.map(url => `<a href="${url}">Read</a>`).join('')}`
export const C19_SITEMAP = `<urlset>${C19_URLS.map(url => `<url><loc>${url}</loc></url>`).join('')}</urlset>`
export const C19_MODEL_CLUSTERS = JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ topic: `Model topic ${i}` })))

export function c19Page(url: URL, linkedTopics = 3): Response {
  const index = C19_URLS.indexOf(url.href)
  if (index === -1) return new Response(null, { status: 404 })

  const topicIndex = Math.floor(index / 2)
  const hasCluster = topicIndex < linkedTopics
  const topic = hasCluster ? C19_TOPICS[topicIndex] : ['volcanology', 'basketball', 'finance', 'forestry', 'botany', 'piano'][index]
  const title = `${topic} ${index % 2 ? 'tutorial' : 'handbook'}`
  const link = hasCluster ? `<a href="./${index % 2 ? 'handbook' : 'tutorial'}#start">Read more</a>` : ''
  return new Response(`<title>${title} | Example</title><h1>${title}</h1><p>Practical ${topic} advice.</p>${link}`, {
    headers: { 'Content-Type': 'text/html' },
  })
}
