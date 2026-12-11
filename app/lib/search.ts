import { or, sql } from "drizzle-orm"
import { emails, messages } from "./schema"

/**
 * 转义 SQLite LIKE 通配符，防止搜索关键词中的 % 或 _ 触发意外通配
 */
export function escapeLikePattern(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
}

/**
 * 构建邮箱地址搜索条件
 */
export function buildMailboxSearchCondition(query: string) {
  const pattern = `%${escapeLikePattern(query)}%`
  return sql`LOWER(${emails.address}) LIKE ${pattern} ESCAPE '\\'`
}

/**
 * 构建邮件搜索条件，匹配主题、发件人、收件人及正文内容
 * 当纯文本正文为空时回退检索 HTML 内容，兼容纯 HTML 邮件
 */
export function buildMessageSearchCondition(query: string) {
  const pattern = `%${escapeLikePattern(query)}%`
  return or(
    sql`LOWER(${messages.subject}) LIKE ${pattern} ESCAPE '\\'`,
    sql`LOWER(${messages.content}) LIKE ${pattern} ESCAPE '\\'`,
    sql`LOWER(COALESCE(${messages.fromAddress}, '')) LIKE ${pattern} ESCAPE '\\'`,
    sql`LOWER(COALESCE(${messages.toAddress}, '')) LIKE ${pattern} ESCAPE '\\'`,
    sql`LOWER(CASE WHEN ${messages.content} = '' THEN COALESCE(${messages.html}, '') ELSE '' END) LIKE ${pattern} ESCAPE '\\'`
  )
}
