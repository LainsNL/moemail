import { messages } from "@/lib/schema"
import { eq, and } from "drizzle-orm"
import { NextResponse } from "next/server"
import { validateEmailShareToken } from "@/lib/shared-data"
import { listMessageAttachmentsMeta } from "@/lib/attachments"

export const runtime = "edge"

// 通过分享token获取单封消息详情
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string; messageId: string }> }
) {
  const { token, messageId } = await params

  try {
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.status }
      )
    }

    const { db, share, email } = validation

    const message = await db.query.messages.findFirst({
      where: and(
        eq(messages.id, messageId),
        eq(messages.emailId, email.id)
      )
    })

    if (!message) {
      return NextResponse.json(
        { error: "Message not found" },
        { status: 404 }
      )
    }

    if (message.type === "sent" && !share.allowSend) {
      return NextResponse.json(
        { error: "该分享链接未开启查看已发送邮件权限" },
        { status: 403 }
      )
    }

    const messageAttachments = await listMessageAttachmentsMeta(db, message.id)

    return NextResponse.json({
      message: {
        id: message.id,
        from_address: message.fromAddress,
        to_address: message.toAddress,
        subject: message.subject,
        content: message.content,
        html: message.html,
        received_at: message.receivedAt.getTime(),
        sent_at: message.sentAt.getTime(),
        type: (message.type as "received" | "sent") || "received",
        attachments: messageAttachments
      }
    })
  } catch (error) {
    console.error("Failed to fetch shared message:", error)
    return NextResponse.json(
      { error: "Failed to fetch message" },
      { status: 500 }
    )
  }
}

// 通过拥有删除权限的分享token删除单封邮件
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ token: string; messageId: string }> }
) {
  const { token, messageId } = await params

  try {
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.status }
      )
    }

    const { db, share, email } = validation
    if (!share.allowDelete) {
      return NextResponse.json(
        { error: "该分享链接未开启删除邮件权限" },
        { status: 403 }
      )
    }

    const message = await db.query.messages.findFirst({
      where: and(
        eq(messages.id, messageId),
        eq(messages.emailId, email.id)
      )
    })

    if (!message) {
      return NextResponse.json(
        { error: "Message not found or already deleted" },
        { status: 404 }
      )
    }

    if (message.type === "sent" && !share.allowSend) {
      return NextResponse.json(
        { error: "无权删除该邮件" },
        { status: 403 }
      )
    }

    await db.delete(messages).where(
      and(eq(messages.id, messageId), eq(messages.emailId, email.id))
    )

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Failed to delete shared message:", error)
    return NextResponse.json(
      { error: "Failed to delete message" },
      { status: 500 }
    )
  }
}
