"use client"

import { useTranslations } from "next-intl"
import { Download, Paperclip } from "lucide-react"
import { formatAttachmentSize, type AttachmentMeta } from "@/lib/attachments"

interface AttachmentListProps {
  attachments?: AttachmentMeta[]
  getDownloadUrl: (attachmentId: string) => string
}

export function AttachmentList({ attachments, getDownloadUrl }: AttachmentListProps) {
  const t = useTranslations("emails.attachments")

  if (!attachments || attachments.length === 0) {
    return null
  }

  const now = Date.now()

  return (
    <div className="border-b border-primary/20 px-4 py-2.5 space-y-2 bg-muted/20">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Paperclip className="h-3.5 w-3.5" />
        <span>{t("title", { count: attachments.length })}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {attachments.map((att) => {
          const isExpired = att.expires_at !== null && att.expires_at < now
          const canDownload = att.stored && !isExpired

          return (
            <div
              key={att.id}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-border bg-background text-xs max-w-full"
            >
              <span className="truncate max-w-[180px] font-medium" title={att.filename}>
                {att.filename}
              </span>
              <span className="text-muted-foreground shrink-0">
                ({formatAttachmentSize(att.size)})
              </span>
              {canDownload ? (
                <a
                  href={getDownloadUrl(att.id)}
                  download={att.filename}
                  className="inline-flex items-center gap-1 text-primary hover:underline shrink-0"
                  title={
                    att.expires_at
                      ? t("expiresAt", { time: new Date(att.expires_at).toLocaleString() })
                      : undefined
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t("download")}</span>
                </a>
              ) : (
                <span className="text-[11px] text-muted-foreground shrink-0">
                  {isExpired ? t("expired") : t("notStored")}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
