import { messages } from "@/lib/schema"
import { eq, and, lt, or, sql, ne, isNull } from "drizzle-orm"
import { NextResponse } from "next/server"
import { encodeCursor, decodeCursor } from "@/lib/cursor"
import { validateEmailShareToken } from "@/lib/shared-data"
import { buildMessageSearchCondition } from "@/lib/search"

export const runtime = "edge"

const PAGE_SIZE = 20

// 通过分享token获取邮箱的消息列表（支持已发送与关键词搜索）
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const { searchParams } = new URL(request.url)
  const cursor = searchParams.get('cursor')
  const messageType = searchParams.get('type')
  const query = searchParams.get('q')?.trim() || ""

  try {
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.status }
      )
    }

    const { db, share, email } = validation
    if (messageType === 'sent' && !share.allowSend) {
      return NextResponse.json(
        { error: "该分享链接未开启发件箱查看权限" },
        { status: 403 }
      )
    }

    const baseConditions = and(
      eq(messages.emailId, email.id),
      messageType === 'sent'
        ? eq(messages.type, "sent")
        : or(
            ne(messages.type, "sent"),
            isNull(messages.type)
          ),
      query ? buildMessageSearchCondition(query) : undefined
    )

    const totalResult = await db.select({ count: sql<number>`count(*)` })
      .from(messages)
      .where(baseConditions)
    const totalCount = Number(totalResult[0].count)

    const conditions = [baseConditions]
    const orderByTime = messageType === 'sent' ? messages.sentAt : messages.receivedAt

    if (cursor) {
      const { timestamp, id } = decodeCursor(cursor)
      const cursorCondition = or(
        lt(orderByTime, new Date(timestamp)),
        and(
          eq(orderByTime, new Date(timestamp)),
          lt(messages.id, id)
        )
      )
      if (cursorCondition) {
        conditions.push(cursorCondition)
      }
    }

    const results = await db.query.messages.findMany({
      where: and(...conditions),
      orderBy: (messages, { desc }) => [
        desc(orderByTime),
        desc(messages.id)
      ],
      limit: PAGE_SIZE + 1
    })

    const hasMore = results.length > PAGE_SIZE
    const nextCursor = hasMore
      ? encodeCursor(
          messageType === 'sent'
            ? results[PAGE_SIZE - 1].sentAt.getTime()
            : results[PAGE_SIZE - 1].receivedAt.getTime(),
          results[PAGE_SIZE - 1].id
        )
      : null
    const messageList = hasMore ? results.slice(0, PAGE_SIZE) : results

    return NextResponse.json({
      messages: messageList.map(msg => ({
        id: msg.id,
        from_address: msg.fromAddress,
        to_address: msg.toAddress,
        subject: msg.subject,
        received_at: msg.receivedAt.getTime(),
        sent_at: msg.sentAt.getTime()
      })),
      nextCursor,
      total: totalCount
    })
  } catch (error) {
    console.error("Failed to fetch shared messages:", error)
    return NextResponse.json(
      { error: "Failed to fetch messages" },
      { status: 500 }
    )
  }
}
