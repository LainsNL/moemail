import { ROLES, type Role } from "./permissions"

export interface RoleEmailDomains {
  emperor: string[]
  duke: string[]
  knight: string[]
  civilian: string[]
}

export interface DomainConfig {
  defaultDomains: string[]
  roleDomains: RoleEmailDomains
}

/**
 * 将逗号分隔的域名字符串解析为去重后的小写域名数组
 */
export function parseDomainList(input?: string | null): string[] {
  if (!input) return []
  const seen = new Set<string>()
  const result: string[] = []

  for (const part of input.split(",")) {
    const domain = part.trim().toLowerCase()
    if (domain && !seen.has(domain)) {
      seen.add(domain)
      result.push(domain)
    }
  }

  return result
}

/**
 * 解析存储在 KV 中的按角色域名配置
 */
export function parseRoleDomains(raw?: string | null): RoleEmailDomains {
  const empty: RoleEmailDomains = {
    emperor: [],
    duke: [],
    knight: [],
    civilian: [],
  }

  if (!raw) return empty

  try {
    const parsed = JSON.parse(raw) as Partial<Record<Role, string | string[]>>
    const normalize = (val?: string | string[]) =>
      Array.isArray(val) ? parseDomainList(val.join(",")) : parseDomainList(val)

    return {
      emperor: normalize(parsed.emperor),
      duke: normalize(parsed.duke),
      knight: normalize(parsed.knight),
      civilian: normalize(parsed.civilian),
    }
  } catch {
    return empty
  }
}

/**
 * 从 KV 读取全局默认开放域名与各角色专属域名配置
 */
export async function getDomainConfig(kv: KVNamespace): Promise<DomainConfig> {
  const [rawDefault, rawRoleDomains] = await Promise.all([
    kv.get("EMAIL_DOMAINS"),
    kv.get("ROLE_EMAIL_DOMAINS"),
  ])

  const roleDomains = parseRoleDomains(rawRoleDomains)
  // 仅当两项配置均从未初始化时，回退使用默认示例域名
  const defaultDomains =
    rawDefault === null && rawRoleDomains === null
      ? ["moemail.app"]
      : parseDomainList(rawDefault)

  return { defaultDomains, roleDomains }
}

/**
 * 计算指定角色可见并允许使用的邮箱域名列表
 * - 皇帝：默认开放域名 + 全部角色域名的汇总
 * - 其他角色：默认开放域名 + 当前角色专属域名
 * - 未登录：仅默认开放域名
 */
export function resolveDomainsForRole(
  role: Role | null | undefined,
  defaultDomains: string[],
  roleDomains: RoleEmailDomains
): string[] {
  const seen = new Set<string>()
  const addAll = (list: string[]) => {
    for (const item of list) {
      if (item && !seen.has(item)) {
        seen.add(item)
      }
    }
  }

  addAll(defaultDomains)

  if (role === ROLES.EMPEROR) {
    addAll(roleDomains.emperor)
    addAll(roleDomains.duke)
    addAll(roleDomains.knight)
    addAll(roleDomains.civilian)
  } else if (role === ROLES.DUKE) {
    addAll(roleDomains.duke)
  } else if (role === ROLES.KNIGHT) {
    addAll(roleDomains.knight)
  } else if (role === ROLES.CIVILIAN) {
    addAll(roleDomains.civilian)
  }

  return Array.from(seen)
}
