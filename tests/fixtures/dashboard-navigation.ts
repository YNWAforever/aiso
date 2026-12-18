export function useParams() {
  const [, lang, , clientId] = location.pathname.split('/')
  return { lang, clientId }
}

export function usePathname() {
  return location.pathname
}

export function useSearchParams() {
  return new URLSearchParams(location.search)
}

export function useRouter() {
  return { push: (href: string) => location.assign(href), refresh: () => location.reload() }
}
