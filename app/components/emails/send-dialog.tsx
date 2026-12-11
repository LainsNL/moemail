"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { useTheme } from "next-themes"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Label } from "@/components/ui/label"
import {
  Bold,
  Code,
  Heading2,
  Italic,
  Link2,
  List,
  Paperclip,
  Quote,
  Send,
  X,
} from "lucide-react"
import { useToast } from "@/components/ui/use-toast"
import { useConfig } from "@/hooks/use-config"
import {
  formatOutgoingEmail,
  MAX_RECIPIENTS_PER_EMAIL,
  parseRecipientList,
  type EmailBodyFormat,
} from "@/lib/email-format"
import {
  ATTACHMENT_LIMITS,
  formatAttachmentSize,
  type AttachmentStoragePolicy,
} from "@/lib/attachments"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export type { EmailBodyFormat as EmailSendFormat }

/**
 * 在浏览器端直接将 File 转为 Base64，避免 Edge Worker 消耗宝贵的 CPU 时间做二进制编解码
 */
function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || "")
      const commaIndex = result.indexOf(",")
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result)
    }
    reader.onerror = () => reject(reader.error || new Error("Failed to read attachment"))
    reader.readAsDataURL(file)
  })
}

interface SendDialogProps {
  emailId: string
  fromAddress: string
  sendEndpoint?: string
  onSendSuccess?: () => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  initialTo?: string
  initialSubject?: string
  initialContent?: string
  hideTrigger?: boolean
  disabled?: boolean
  attachmentPolicy?: AttachmentStoragePolicy
}

export function SendDialog({
  emailId,
  fromAddress,
  sendEndpoint,
  onSendSuccess,
  open: controlledOpen,
  onOpenChange: setControlledOpen,
  initialTo = "",
  initialSubject = "",
  initialContent = "",
  hideTrigger = false,
  disabled = false,
  attachmentPolicy: attachmentPolicyProp,
}: SendDialogProps) {
  const t = useTranslations("emails.send")
  const tList = useTranslations("emails.list")
  const tCommon = useTranslations("common.actions")
  const [internalOpen, setInternalOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [to, setTo] = useState(initialTo)
  const [cc, setCc] = useState("")
  const [bcc, setBcc] = useState("")
  const [showCcBcc, setShowCcBcc] = useState(false)
  const [subject, setSubject] = useState(initialSubject)
  const [content, setContent] = useState(initialContent)
  const [format, setFormat] = useState<EmailBodyFormat>("markdown")
  const [files, setFiles] = useState<File[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { toast } = useToast()
  const { resolvedTheme } = useTheme()
  const { config } = useConfig(!attachmentPolicyProp)

  // 实时解析收件人、抄送与密送列表，用于格式提示和人数上限校验
  const recipientSummary = useMemo(() => {
    const toParsed = parseRecipientList(to)
    const ccParsed = parseRecipientList(cc)
    const bccParsed = parseRecipientList(bcc)
    return {
      toValid: toParsed.valid,
      totalRecipients:
        toParsed.valid.length + ccParsed.valid.length + bccParsed.valid.length,
      invalidEmails: [
        ...toParsed.invalid,
        ...ccParsed.invalid,
        ...bccParsed.invalid,
      ],
    }
  }, [to, cc, bcc])

  // 生成与实际发送完全一致的 HTML 预览文档
  const previewSrcDoc = useMemo(() => {
    const { html } = formatOutgoingEmail(content, format)
    const isDark = resolvedTheme === "dark"
    return `<!DOCTYPE html>
<html>
  <head>
    <base target="_blank" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        font-family: system-ui, -apple-system, sans-serif;
        font-size: 14px;
        line-height: 1.6;
        color: ${isDark ? "#f4f4f5" : "#18181b"};
        background: ${isDark ? "#18181b" : "#ffffff"};
      }
      body { padding: 12px; }
      img { max-width: 100%; height: auto; }
      a { color: #2563eb; }
    </style>
  </head>
  <body>${html}</body>
</html>`
  }, [content, format, resolvedTheme])

  const retentionMs =
    attachmentPolicyProp?.retentionMs ??
    config?.attachmentRetentionMs ??
    ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS
  const maxStoredFileBytes =
    attachmentPolicyProp?.maxStoredFileBytes ??
    config?.attachmentMaxFileBytes ??
    ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_FILE_BYTES
  const maxStoredTotalBytes =
    attachmentPolicyProp?.maxStoredTotalBytes ??
    config?.attachmentMaxTotalBytes ??
    ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_TOTAL_BYTES
  const maxSendMb = Math.round(ATTACHMENT_LIMITS.MAX_SEND_TOTAL_BYTES / (1024 * 1024))
  const maxFileMb = Number((maxStoredFileBytes / (1024 * 1024)).toFixed(2))
  const maxTotalMb = Number((maxStoredTotalBytes / (1024 * 1024)).toFixed(2))

  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : internalOpen
  const setOpen = (next: boolean) => {
    if (isControlled) {
      setControlledOpen?.(next)
    } else {
      setInternalOpen(next)
    }
  }

  // 打开弹窗时同步预填字段（支持回复场景）
  useEffect(() => {
    if (open) {
      setTo(initialTo)
      setCc("")
      setBcc("")
      setShowCcBcc(false)
      setSubject(initialSubject)
      setContent(initialContent)
      setFiles([])
    }
  }, [open, initialTo, initialSubject, initialContent])

  // 在光标或选区位置插入 Markdown 格式语法
  const applyMarkdownSyntax = (prefix: string, suffix = "", placeholder = "") => {
    const el = textareaRef.current
    if (!el) {
      setContent((prev) => `${prev}${prefix}${placeholder}${suffix}`)
      return
    }

    const start = el.selectionStart
    const end = el.selectionEnd
    const selected = content.slice(start, end) || placeholder
    const nextValue = content.slice(0, start) + prefix + selected + suffix + content.slice(end)
    setContent(nextValue)

    requestAnimationFrame(() => {
      el.focus()
      const cursorStart = start + prefix.length
      const cursorEnd = cursorStart + selected.length
      el.setSelectionRange(cursorStart, cursorEnd)
    })
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || [])
    e.target.value = ""
    if (!selected.length) return

    const combined = [...files, ...selected]
    if (combined.length > ATTACHMENT_LIMITS.MAX_SEND_COUNT) {
      toast({
        title: tList("error"),
        description: t("attachmentCountLimit", { max: ATTACHMENT_LIMITS.MAX_SEND_COUNT }),
        variant: "destructive",
      })
      return
    }

    const totalSize = combined.reduce((sum, item) => sum + item.size, 0)
    if (totalSize > ATTACHMENT_LIMITS.MAX_SEND_TOTAL_BYTES) {
      toast({
        title: tList("error"),
        description: t("attachmentSizeLimit", {
          max: Math.round(ATTACHMENT_LIMITS.MAX_SEND_TOTAL_BYTES / (1024 * 1024)),
        }),
        variant: "destructive",
      })
      return
    }

    setFiles(combined)
  }

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== index))
  }

  const handleSend = async () => {
    if (!to.trim() || !subject.trim() || !content.trim()) {
      toast({
        title: tList("error"),
        description: t("multiToPlaceholder") + ", " + t("subjectPlaceholder") + ", " + t("contentPlaceholderText"),
        variant: "destructive"
      })
      return
    }

    if (recipientSummary.invalidEmails.length > 0) {
      toast({
        title: tList("error"),
        description: t("invalidRecipientsError", {
          emails: recipientSummary.invalidEmails.join(", "),
        }),
        variant: "destructive"
      })
      return
    }

    if (recipientSummary.toValid.length === 0) {
      toast({
        title: tList("error"),
        description: t("multiToPlaceholder") + ", " + t("subjectPlaceholder") + ", " + t("contentPlaceholderText"),
        variant: "destructive"
      })
      return
    }

    if (recipientSummary.totalRecipients > MAX_RECIPIENTS_PER_EMAIL) {
      toast({
        title: tList("error"),
        description: t("recipientLimitError", { max: MAX_RECIPIENTS_PER_EMAIL }),
        variant: "destructive"
      })
      return
    }

    setLoading(true)
    try {
      const targetUrl = sendEndpoint || `/api/emails/${emailId}/send`
      const attachments =
        files.length > 0
          ? await Promise.all(
              files.map(async (file) => ({
                filename: file.name || "attachment",
                contentType: file.type || "application/octet-stream",
                base64Content: await readFileAsBase64(file),
              }))
            )
          : undefined

      const response = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: to.trim(),
          ...(cc.trim() ? { cc: cc.trim() } : {}),
          ...(bcc.trim() ? { bcc: bcc.trim() } : {}),
          subject: subject.trim(),
          content,
          format,
          ...(attachments ? { attachments } : {}),
        }),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        toast({
          title: tList("error"),
          description: (data as { error?: string }).error || t("failed"),
          variant: "destructive"
        })
        return
      }

      toast({
        title: tList("success"),
        description: t("success")
      })
      setOpen(false)
      setTo("")
      setCc("")
      setBcc("")
      setShowCcBcc(false)
      setSubject("")
      setContent("")
      setFiles([])

      onSendSuccess?.()
    } catch {
      toast({
        title: tList("error"),
        description: t("failed"),
        variant: "destructive"
      })
    } finally {
      setLoading(false)
    }
  }

  const contentPlaceholder =
    format === "html"
      ? t("contentPlaceholderHtml")
      : format === "markdown"
        ? t("contentPlaceholderMarkdown")
        : t("contentPlaceholderText")

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <TooltipProvider>
          <Tooltip>
            <DialogTrigger asChild>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  className="h-8 gap-2 hover:bg-primary/10 hover:text-primary transition-colors"
                >
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline">{t("title")}</span>
                </Button>
              </TooltipTrigger>
            </DialogTrigger>
            <TooltipContent className="sm:hidden">
              <p>{t("title")}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      <DialogContent className="sm:max-w-[920px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {t("from")}: {fromAddress}
              </span>
              <div className="flex items-center gap-3">
                {recipientSummary.totalRecipients > 0 && (
                  <span
                    className={
                      recipientSummary.totalRecipients > MAX_RECIPIENTS_PER_EMAIL
                        ? "text-destructive font-medium"
                        : ""
                    }
                  >
                    {t("recipientCountHint", {
                      count: recipientSummary.totalRecipients,
                      max: MAX_RECIPIENTS_PER_EMAIL,
                    })}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowCcBcc((prev) => !prev)}
                  className="text-primary hover:underline cursor-pointer"
                >
                  {showCcBcc ? t("hideCcBcc") : t("addCcBcc")}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Input
                value={to}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTo(e.target.value)}
                placeholder={t("multiToPlaceholder")}
              />
              <Input
                value={subject}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSubject(e.target.value)}
                placeholder={t("subjectPlaceholder")}
              />
            </div>

            {showCcBcc && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Input
                  value={cc}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCc(e.target.value)}
                  placeholder={t("ccPlaceholder")}
                />
                <Input
                  value={bcc}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBcc(e.target.value)}
                  placeholder={t("bccPlaceholder")}
                />
              </div>
            )}

            {recipientSummary.invalidEmails.length > 0 && (
              <p className="text-xs text-destructive">
                {t("invalidRecipientsError", {
                  emails: recipientSummary.invalidEmails.join(", "),
                })}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <RadioGroup
                value={format}
                onValueChange={(value) => setFormat(value as EmailBodyFormat)}
                className="flex flex-wrap items-center gap-4"
              >
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="markdown" id={`send-format-md-${emailId}`} />
                  <Label htmlFor={`send-format-md-${emailId}`} className="text-xs cursor-pointer">
                    {t("formatMarkdown")}
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="text" id={`send-format-text-${emailId}`} />
                  <Label htmlFor={`send-format-text-${emailId}`} className="text-xs cursor-pointer">
                    {t("formatText")}
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="html" id={`send-format-html-${emailId}`} />
                  <Label htmlFor={`send-format-html-${emailId}`} className="text-xs cursor-pointer">
                    {t("formatHtml")}
                  </Label>
                </div>
              </RadioGroup>

              {format === "markdown" && (
                <div className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-muted/30 p-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title={t("toolbarBold")}
                    onClick={() => applyMarkdownSyntax("**", "**", "bold")}
                  >
                    <Bold className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title={t("toolbarItalic")}
                    onClick={() => applyMarkdownSyntax("*", "*", "italic")}
                  >
                    <Italic className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title={t("toolbarHeading")}
                    onClick={() => applyMarkdownSyntax("## ", "", "Title")}
                  >
                    <Heading2 className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title={t("toolbarList")}
                    onClick={() => applyMarkdownSyntax("- ", "", "item")}
                  >
                    <List className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title={t("toolbarQuote")}
                    onClick={() => applyMarkdownSyntax("> ", "", "quote")}
                  >
                    <Quote className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title={t("toolbarCode")}
                    onClick={() => applyMarkdownSyntax("`", "`", "code")}
                  >
                    <Code className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title={t("toolbarLink")}
                    onClick={() => applyMarkdownSyntax("[", "](https://)", "text")}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>

            {/* 左栏编辑输入框 + 右栏实时渲染预览 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="flex flex-col rounded-md border border-border overflow-hidden bg-background">
                <div className="px-3 py-1.5 border-b border-border bg-muted/30 text-xs font-medium text-muted-foreground">
                  {t("editMode")}
                </div>
                <Textarea
                  ref={textareaRef}
                  value={content}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setContent(e.target.value)}
                  placeholder={contentPlaceholder}
                  className="h-[260px] resize-none border-0 rounded-none focus-visible:ring-0 font-mono text-sm"
                />
              </div>

              <div className="flex flex-col rounded-md border border-border overflow-hidden bg-background">
                <div className="px-3 py-1.5 border-b border-border bg-muted/30 text-xs flex items-center justify-between gap-2">
                  <span className="font-medium text-muted-foreground shrink-0">{t("previewMode")}</span>
                  <span className="text-muted-foreground truncate">
                    {subject.trim() || t("noSubject")}
                  </span>
                </div>
                {content.trim() ? (
                  <iframe
                    srcDoc={previewSrcDoc}
                    sandbox=""
                    title="Email Preview"
                    className="w-full h-[260px] border-0 bg-transparent"
                  />
                ) : (
                  <div className="h-[260px] flex items-center justify-center text-xs text-muted-foreground px-4 text-center">
                    {t("previewEmpty")}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleFileSelect}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading || files.length >= ATTACHMENT_LIMITS.MAX_SEND_COUNT}
              >
                <Paperclip className="h-3.5 w-3.5" />
                {t("addAttachment")}
              </Button>
              <span className="text-[11px] text-muted-foreground">
                {retentionMs === 0 || maxStoredFileBytes === 0
                  ? t("attachmentHintNoStore", {
                      maxCount: ATTACHMENT_LIMITS.MAX_SEND_COUNT,
                      maxSendMb,
                    })
                  : t("attachmentHint", {
                      maxCount: ATTACHMENT_LIMITS.MAX_SEND_COUNT,
                      maxSendMb,
                      maxFileMb,
                      maxTotalMb,
                    })}
              </span>
            </div>

            {files.length > 0 && (
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {files.map((file, index) => (
                  <div
                    key={`${file.name}-${file.size}-${index}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-border bg-muted/40 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-medium">{file.name}</span>
                      <span className="text-muted-foreground shrink-0">
                        ({formatAttachmentSize(file.size)})
                      </span>
                      {(retentionMs === 0 || file.size > maxStoredFileBytes) && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0">
                          {t("sendOnlyBadge")}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFile(index)}
                      className="text-muted-foreground hover:text-destructive shrink-0"
                      aria-label="Remove attachment"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={loading}>
            {tCommon("cancel")}
          </Button>
          <Button onClick={handleSend} disabled={loading}>
            {loading ? t("sending") : t("send")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
