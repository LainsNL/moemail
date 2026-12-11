import { NextResponse } from "next/server"
import { resolveSharedSendCapability, validateEmailShareToken } from "@/lib/shared-data"

export const runtime = "edge"

// 通过分享token获取邮箱信息及可用权限
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params

  try {
    const validation = await validateEmailShareToken(token)
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.status }
      )
    }

    const { share, email } = validation
    const sendCap = await resolveSharedSendCapability(share.allowSend, email.userId)

    return NextResponse.json({
      email: {
        id: email.id,
        address: email.address,
        createdAt: email.createdAt,
        expiresAt: email.expiresAt,
      },
      permissions: {
        allowSend: share.allowSend,
        allowDelete: share.allowDelete,
      },
      canSend: sendCap.canSend,
      sendDisabledReason: sendCap.sendDisabledReason,
    })
  } catch (error) {
    console.error("Failed to fetch shared email:", error)
    return NextResponse.json(
      { error: "Failed to fetch shared email" },
      { status: 500 }
    )
  }
}
