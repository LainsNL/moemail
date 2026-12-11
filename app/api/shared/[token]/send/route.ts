import { NextResponse } from "next/server"
import { getRequestContext } from "@cloudflare/next-on-pages"
import { sendEmailFromMailbox, type EmailBodyFormat } from "@/lib/email-send"
import { validateEmailShareToken } from "@/lib/shared-data"

export const runtime = "edge"

interface SharedSendEmailRequest {
  to: string
  subject: string
  content: string
  format?: EmailBodyFormat
}

// 通过拥有发件权限的分享链接发送邮件
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.status }
      )
    }

    const { db, share, email } = validation
    if (!share.allowSend) {
      return NextResponse.json(
        { error: "该分享链接未开启发送邮件权限" },
        { status: 403 }
      )
    }

    if (!email.userId) {
      return NextResponse.json(
        { error: "邮箱所属用户不存在，无法校验发件权限" },
        { status: 403 }
      )
    }

    const body = await request.json() as SharedSendEmailRequest
    const env = getRequestContext().env
    const result = await sendEmailFromMailbox({
      db,
      env,
      emailId: email.id,
      fromAddress: email.address,
      ownerUserId: email.userId,
      payload: body,
    })

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      )
    }

    return NextResponse.json({
      success: true,
      message: "邮件发送成功",
    })
  } catch (error) {
    console.error("Failed to send email via share link:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "发送邮件失败" },
      { status: 500 }
    )
  }
}
