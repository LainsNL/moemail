import { hasPermission, PERMISSIONS, Role, ROLES } from "@/lib/permissions"
import { getRequestContext } from "@cloudflare/next-on-pages"
import { EMAIL_CONFIG } from "@/config"
import { checkPermission, getUserRole } from "@/lib/auth"
import { getUserId } from "@/lib/apiKey"
import { getDomainConfig, parseDomainList, resolveDomainsForRole } from "@/lib/domains"
import {
  ATTACHMENT_LIMITS,
  ATTACHMENT_RETENTION_VALUES,
  getAttachmentPolicy,
  normalizeStoredByteLimit,
} from "@/lib/attachments"

export const runtime = "edge"

export async function GET() {
  const env = getRequestContext().env
  const userId = await getUserId()
  const userRole = userId ? await getUserRole(userId) : null
  const canManageConfig = userRole
    ? hasPermission([userRole], PERMISSIONS.MANAGE_CONFIG)
    : false

  const [
    defaultRole,
    domainConfig,
    adminContact,
    maxEmails,
    attachmentPolicy,
    turnstileEnabled,
    turnstileSiteKey,
    turnstileSecretKey
  ] = await Promise.all([
    env.SITE_CONFIG.get("DEFAULT_ROLE"),
    getDomainConfig(env.SITE_CONFIG),
    env.SITE_CONFIG.get("ADMIN_CONTACT"),
    env.SITE_CONFIG.get("MAX_EMAILS"),
    getAttachmentPolicy(env.SITE_CONFIG),
    env.SITE_CONFIG.get("TURNSTILE_ENABLED"),
    env.SITE_CONFIG.get("TURNSTILE_SITE_KEY"),
    env.SITE_CONFIG.get("TURNSTILE_SECRET_KEY")
  ])

  const visibleDomains = resolveDomainsForRole(
    userRole,
    domainConfig.defaultDomains,
    domainConfig.roleDomains
  )

  return Response.json({
    defaultRole: defaultRole || ROLES.CIVILIAN,
    emailDomains: visibleDomains.join(","),
    adminContact: adminContact || "",
    maxEmails: maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString(),
    attachmentRetentionMs: attachmentPolicy.retentionMs,
    attachmentMaxFileBytes: attachmentPolicy.maxStoredFileBytes,
    attachmentMaxTotalBytes: attachmentPolicy.maxStoredTotalBytes,
    roleDomainsConfig: canManageConfig ? {
      defaultDomains: domainConfig.defaultDomains.join(","),
      roleDomains: {
        emperor: domainConfig.roleDomains.emperor.join(","),
        duke: domainConfig.roleDomains.duke.join(","),
        knight: domainConfig.roleDomains.knight.join(","),
        civilian: domainConfig.roleDomains.civilian.join(","),
      },
    } : undefined,
    turnstile: canManageConfig ? {
      enabled: turnstileEnabled === "true",
      siteKey: turnstileSiteKey || "",
      secretKey: turnstileSecretKey || "",
    } : undefined
  })
}

export async function POST(request: Request) {
  const canAccess = await checkPermission(PERMISSIONS.MANAGE_CONFIG)

  if (!canAccess) {
    return Response.json({
      error: "权限不足"
    }, { status: 403 })
  }

  const {
    defaultRole,
    emailDomains,
    roleDomains,
    adminContact,
    maxEmails,
    attachmentRetentionMs,
    attachmentMaxFileBytes,
    attachmentMaxTotalBytes,
    turnstile
  } = await request.json() as { 
    defaultRole: Exclude<Role, typeof ROLES.EMPEROR>,
    emailDomains: string,
    roleDomains?: {
      emperor?: string,
      duke?: string,
      knight?: string,
      civilian?: string,
    },
    adminContact: string,
    maxEmails: string,
    attachmentRetentionMs?: number,
    attachmentMaxFileBytes?: number,
    attachmentMaxTotalBytes?: number,
    turnstile?: {
      enabled: boolean,
      siteKey: string,
      secretKey: string
    }
  }
  
  if (![ROLES.DUKE, ROLES.KNIGHT, ROLES.CIVILIAN].includes(defaultRole)) {
    return Response.json({ error: "无效的角色" }, { status: 400 })
  }

  const turnstileConfig = turnstile ?? {
    enabled: false,
    siteKey: "",
    secretKey: ""
  }

  if (turnstileConfig.enabled && (!turnstileConfig.siteKey || !turnstileConfig.secretKey)) {
    return Response.json({ error: "Turnstile 启用时需要提供 Site Key 和 Secret Key" }, { status: 400 })
  }

  const env = getRequestContext().env
  const normalizedDefaultDomains = parseDomainList(emailDomains).join(",")
  const kvWrites: Promise<void>[] = [
    env.SITE_CONFIG.put("DEFAULT_ROLE", defaultRole),
    env.SITE_CONFIG.put("EMAIL_DOMAINS", normalizedDefaultDomains),
    env.SITE_CONFIG.put("ADMIN_CONTACT", adminContact),
    env.SITE_CONFIG.put("MAX_EMAILS", maxEmails),
    env.SITE_CONFIG.put("TURNSTILE_ENABLED", turnstileConfig.enabled.toString()),
    env.SITE_CONFIG.put("TURNSTILE_SITE_KEY", turnstileConfig.siteKey),
    env.SITE_CONFIG.put("TURNSTILE_SECRET_KEY", turnstileConfig.secretKey)
  ]

  if (roleDomains !== undefined) {
    kvWrites.push(
      env.SITE_CONFIG.put(
        "ROLE_EMAIL_DOMAINS",
        JSON.stringify({
          emperor: parseDomainList(roleDomains.emperor),
          duke: parseDomainList(roleDomains.duke),
          knight: parseDomainList(roleDomains.knight),
          civilian: parseDomainList(roleDomains.civilian),
        })
      )
    )
  }

  if (
    attachmentRetentionMs !== undefined &&
    ATTACHMENT_RETENTION_VALUES.includes(
      attachmentRetentionMs as (typeof ATTACHMENT_RETENTION_VALUES)[number]
    )
  ) {
    kvWrites.push(
      env.SITE_CONFIG.put("ATTACHMENT_RETENTION_MS", String(attachmentRetentionMs))
    )
  }

  if (attachmentMaxFileBytes !== undefined || attachmentMaxTotalBytes !== undefined) {
    const normalizedFile = normalizeStoredByteLimit(
      attachmentMaxFileBytes,
      ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_FILE_BYTES
    )
    const normalizedTotal = Math.max(
      normalizedFile,
      normalizeStoredByteLimit(
        attachmentMaxTotalBytes,
        ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_TOTAL_BYTES
      )
    )
    kvWrites.push(
      env.SITE_CONFIG.put("ATTACHMENT_MAX_FILE_BYTES", String(normalizedFile)),
      env.SITE_CONFIG.put("ATTACHMENT_MAX_TOTAL_BYTES", String(normalizedTotal))
    )
  }

  await Promise.all(kvWrites)

  return Response.json({ success: true })
} 
