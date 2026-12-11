import { createDb } from "@/lib/db"
import { emailShares, messageShares, messages, emails } from "@/lib/schema"
import { checkSendPermission } from "@/lib/send-permissions"
import {
  getAttachmentPolicy,
  listMessageAttachmentsMeta,
  type AttachmentMeta,
  type AttachmentStoragePolicy,
} from "@/lib/attachments"
import { getRequestContext } from "@cloudflare/next-on-pages"
import { eq, desc, and, or, ne, isNull, sql } from "drizzle-orm"

export interface SharedPermissions {
  allowSend: boolean
  allowDelete: boolean
}

export interface SharedEmail {
  id: string
  address: string
  createdAt: Date
  expiresAt: Date
  permissions: SharedPermissions
  canSend: boolean
  sendDisabledReason?: string
  attachmentPolicy?: AttachmentStoragePolicy
}

export interface SharedMessage {
  id: string
  from_address?: string
  to_address?: string
  subject: string
  content?: string
  html?: string
  received_at?: Date
  sent_at?: Date
  type?: string
  attachments?: AttachmentMeta[]
  expiresAt?: Date
  emailAddress?: string
  emailExpiresAt?: Date
}

/**
 * 统一校验邮箱分享 token 的有效性、启用状态与过期时间
 */
export async function validateEmailShareToken(token: string) {
  const db = createDb()
  const share = await db.query.emailShares.findFirst({
    where: eq(emailShares.token, token),
    with: {
      email: true,
    },
  })

  if (!share) {
    return {
      ok: false as const,
      status: 404,
      error: "Share link not found or expired",
    }
  }

  if (!share.enabled) {
    return {
      ok: false as const,
      status: 403,
      error: "Share link has been disabled",
    }
  }

  const now = new Date()
  if (share.expiresAt && share.expiresAt < now) {
    return {
      ok: false as const,
      status: 410,
      error: "Share link has expired",
    }
  }

  if (share.email.expiresAt < now) {
    return {
      ok: false as const,
      status: 410,
      error: "Email has expired",
    }
  }

  return {
    ok: true as const,
    db,
    share,
    email: share.email,
  }
}

/**
 * 评估分享链接当前是否实际可发件（综合链接权限、全站发信开关与邮箱主人限额）
 */
export async function resolveSharedSendCapability(
  allowSend: boolean,
  ownerUserId: string | null
): Promise<{ canSend: boolean; sendDisabledReason?: string }> {
  if (!allowSend) {
    return { canSend: false }
  }
  if (!ownerUserId) {
    return { canSend: false, sendDisabledReason: "邮箱所属用户不存在" }
  }
  const result = await checkSendPermission(ownerUserId)
  return {
    canSend: result.canSend,
    sendDisabledReason: result.canSend ? undefined : result.error,
  }
}

export async function getSharedEmail(token: string): Promise<SharedEmail | null> {
  try {
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return null
    }

    const { share, email } = validation
    const [sendCap, attachmentPolicy] = await Promise.all([
      resolveSharedSendCapability(share.allowSend, email.userId),
      share.allowSend
        ? getAttachmentPolicy(getRequestContext().env.SITE_CONFIG)
        : Promise.resolve(undefined),
    ])

    return {
      id: email.id,
      address: email.address,
      createdAt: email.createdAt,
      expiresAt: email.expiresAt,
      permissions: {
        allowSend: share.allowSend,
        allowDelete: share.allowDelete,
      },
      canSend: sendCap.canSend,
      sendDisabledReason: sendCap.sendDisabledReason,
      attachmentPolicy,
    }
  } catch (error) {
    console.error("Failed to fetch shared email:", error)
    return null
  }
}

export interface SharedMessagesResult {
  messages: SharedMessage[]
  nextCursor: string | null
  total: number
}

export async function getSharedEmailMessages(token: string, limit = 20): Promise<SharedMessagesResult> {
  try {
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return { messages: [], nextCursor: null, total: 0 }
    }

    const { db, share } = validation

    const baseConditions = and(
      eq(messages.emailId, share.emailId),
      or(
        ne(messages.type, "sent"),
        isNull(messages.type)
      )
    )

    const totalResult = await db.select({ count: sql<number>`count(*)` })
      .from(messages)
      .where(baseConditions)
    const totalCount = Number(totalResult[0].count)

    const messageList = await db.query.messages.findMany({
      where: baseConditions,
      orderBy: [desc(messages.receivedAt), desc(messages.id)],
      limit: limit + 1,
    })

    const hasMore = messageList.length > limit
    const results = hasMore ? messageList.slice(0, limit) : messageList

    let nextCursor: string | null = null
    if (hasMore) {
      const { encodeCursor } = await import("@/lib/cursor")
      const lastMessage = results[results.length - 1]
      nextCursor = encodeCursor(
        lastMessage.receivedAt.getTime(),
        lastMessage.id
      )
    }

    return {
      messages: results.map(msg => ({
        id: msg.id,
        from_address: msg.fromAddress ?? undefined,
        to_address: msg.toAddress ?? undefined,
        subject: msg.subject,
        received_at: msg.receivedAt,
        sent_at: msg.sentAt,
      })),
      nextCursor,
      total: totalCount,
    }
  } catch (error) {
    console.error("Failed to fetch shared email messages:", error)
    return { messages: [], nextCursor: null, total: 0 }
  }
}

export async function getSharedMessage(token: string): Promise<SharedMessage | null> {
  const db = createDb()

  try {
    const share = await db.query.messageShares.findFirst({
      where: eq(messageShares.token, token)
    })

    if (!share) {
      return null
    }

    if (share.expiresAt && share.expiresAt < new Date()) {
      return null
    }

    const message = await db.query.messages.findFirst({
      where: eq(messages.id, share.messageId)
    })

    if (!message) {
      return null
    }

    const email = await db.query.emails.findFirst({
      where: eq(emails.id, message.emailId)
    })

    const messageAttachments = await listMessageAttachmentsMeta(db, message.id)

    return {
      id: message.id,
      from_address: message.fromAddress ?? undefined,
      to_address: message.toAddress ?? undefined,
      subject: message.subject,
      content: message.content ?? undefined,
      html: message.html ?? undefined,
      received_at: message.receivedAt,
      sent_at: message.sentAt,
      attachments: messageAttachments,
      expiresAt: share.expiresAt ?? undefined,
      emailAddress: email?.address,
      emailExpiresAt: email?.expiresAt,
    }
  } catch (error) {
    console.error("Failed to fetch shared message:", error)
    return null
  }
}
