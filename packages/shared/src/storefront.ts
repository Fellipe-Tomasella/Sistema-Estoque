// Loja virtual (docs/11): o site fica em `<sistema>/<nome-da-loja>`, no mesmo endereço do painel.

/** Primeiro trecho das rotas do painel e do servidor: não pode ser o nome da loja. */
export const PANEL_PATHS = [
  'api',
  'assets',
  'admin',
  'produtos',
  'estoque',
  'vender',
  'pdv',
  'vendas',
  'clientes',
  'fiado',
  'pendencias',
  'pedidos',
  'relatorios',
  'fechamento',
  'configuracoes',
  'login',
  'esqueci-senha',
  'redefinir-senha',
] as const

/** Letras minúsculas sem acento, números e hífen entre eles; 3 a 40 caracteres. */
export const STORE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Sugestão de caminho a partir do nome: “Jooliv Lingeries” → “jooliv-lingeries”. */
export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
}

/** Mensagem de erro do caminho, ou null se ele serve. */
export function storeSlugProblem(slug: string): string | null {
  if (slug.length < 3 || slug.length > 40) return 'O endereço precisa ter de 3 a 40 caracteres.'
  if (!STORE_SLUG.test(slug)) return 'Use só letras minúsculas sem acento, números e hífen (ex.: jooliv-lingeries).'
  if ((PANEL_PATHS as readonly string[]).includes(slug)) return 'Esse endereço já é uma tela do sistema. Escolha outro.'
  return null
}

/** WhatsApp só com dígitos e DDI: sem DDI (10 ou 11 dígitos), assume Brasil (55). null = inválido. */
export function normalizeWhatsapp(text: string): string | null {
  const digits = text.replace(/\D/g, '')
  const full = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits
  return full.length >= 12 && full.length <= 13 ? full : null
}

const DOMAIN = /^(?=.{4,200}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/

/** “https://www.Jooliv.com.br/” → “jooliv.com.br”. null = não é um domínio. O `www.` é tratado à parte. */
export function normalizeDomain(text: string): string | null {
  try {
    const host = new URL(`http://${text.trim().replace(/^[a-z]+:\/\//i, '')}`).hostname.replace(/^www\./, '')
    return DOMAIN.test(host) ? host : null
  } catch {
    return null
  }
}

/** Domínio principal (`loja.com`, `loja.com.br`) também atende com `www.`; subdomínio (`site.loja.com`), não. */
export function domainHosts(domain: string): string[] {
  const labels = domain.split('.')
  const registrable =
    labels.length === 2 || (labels.length === 3 && /^[a-z]{2}$/.test(labels[2]!) && labels[1]!.length <= 3)
  return registrable ? [domain, `www.${domain}`] : [domain]
}
