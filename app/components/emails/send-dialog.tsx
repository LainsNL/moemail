"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Label } from "@/components/ui/label"
import { Send } from "lucide-react"
import { useToast } from "@/components/ui/use-toast"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export type EmailSendFormat = "text" | "html"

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
}: SendDialogProps) {
  const t = useTranslations("emails.send")
  const tList = useTranslations("emails.list")
  const tCommon = useTranslations("common.actions")
  const [internalOpen, setInternalOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [to, setTo] = useState(initialTo)
  const [subject, setSubject] = useState(initialSubject)
  const [content, setContent] = useState(initialContent)
  const [format, setFormat] = useState<EmailSendFormat>("text")
  const { toast } = useToast()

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
      setSubject(initialSubject)
      setContent(initialContent)
    }
  }, [open, initialTo, initialSubject, initialContent])

  const handleSend = async () => {
    if (!to.trim() || !subject.trim() || !content.trim()) {
      toast({
        title: tList("error"),
        description: t("toPlaceholder") + ", " + t("subjectPlaceholder") + ", " + t("contentPlaceholderText"),
        variant: "destructive"
      })
      return
    }

    setLoading(true)
    try {
      const targetUrl = sendEndpoint || `/api/emails/${emailId}/send`
      const response = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.trim(), subject: subject.trim(), content, format })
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
      setSubject("")
      setContent("")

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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="text-sm text-muted-foreground">
            {t("from")}: {fromAddress}
          </div>
          <Input
            value={to}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTo(e.target.value)}
            placeholder={t("toPlaceholder")}
          />
          <Input
            value={subject}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSubject(e.target.value)}
            placeholder={t("subjectPlaceholder")}
          />
          <div className="space-y-2">
            <RadioGroup
              value={format}
              onValueChange={(value) => setFormat(value as EmailSendFormat)}
              className="flex items-center gap-4"
            >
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
            <Textarea
              value={content}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setContent(e.target.value)}
              placeholder={format === "html" ? t("contentPlaceholderHtml") : t("contentPlaceholderText")}
              rows={6}
            />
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
