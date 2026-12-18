import type { Cookie } from 'electron'
export function cookieText(cookies: Cookie[], url: string) {
  const u = new URL(url)
  return [
    '# Netscape HTTP Cookie File',
    ...cookies
      .filter((c) => {
        const domain = (c.domain || '').replace(/^\./, '')
        const scope = c.path || '/'
        return (
          domain &&
          (!c.expirationDate || c.expirationDate > Date.now() / 1000) &&
          (u.pathname === scope || u.pathname.startsWith(scope.endsWith('/') ? scope : scope + '/')) &&
          (u.hostname === domain || (!c.hostOnly && u.hostname.endsWith('.' + domain))) &&
          (!c.secure || u.protocol === 'https:') &&
          ![c.name, c.value, c.path, c.domain].some((v) => /[\r\n\t]/.test(v || ''))
        )
      })
      .map((c) =>
        [
          c.hostOnly ? u.hostname : '.' + c.domain!.replace(/^\./, ''),
          c.hostOnly ? 'FALSE' : 'TRUE',
          c.path || '/',
          c.secure ? 'TRUE' : 'FALSE',
          Math.floor(c.expirationDate || 0),
          c.name,
          c.value,
        ].join('\t'),
      ),
    '',
  ].join('\n')
}
