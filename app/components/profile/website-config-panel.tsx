"use client"

import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Settings } from "lucide-react"
import { useToast } from "@/components/ui/use-toast"
import { useState, useEffect } from "react"
import { Role, ROLES } from "@/lib/permissions"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Eye, EyeOff } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { EMAIL_CONFIG } from "@/config"
import { useConfig } from "@/hooks/use-config"
import { ATTACHMENT_LIMITS } from "@/lib/attachments"

export function WebsiteConfigPanel() {
  const t = useTranslations("profile.website")
  const tCard = useTranslations("profile.card")
  const { fetch: refreshGlobalConfig } = useConfig()
  const [defaultRole, setDefaultRole] = useState<string>("")
  const [emailDomains, setEmailDomains] = useState<string>("")
  const [emperorDomains, setEmperorDomains] = useState<string>("")
  const [dukeDomains, setDukeDomains] = useState<string>("")
  const [knightDomains, setKnightDomains] = useState<string>("")
  const [adminContact, setAdminContact] = useState<string>("")
  const [maxEmails, setMaxEmails] = useState<string>(EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString())
  const [attachmentRetentionMs, setAttachmentRetentionMs] = useState<string>(
    ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS.toString()
  )
  const [attachmentMaxFileMb, setAttachmentMaxFileMb] = useState<string>(
    (ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_FILE_BYTES / (1024 * 1024)).toString()
  )
  const [attachmentMaxTotalMb, setAttachmentMaxTotalMb] = useState<string>(
    (ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_TOTAL_BYTES / (1024 * 1024)).toString()
  )
  const [turnstileEnabled, setTurnstileEnabled] = useState(false)
  const [turnstileSiteKey, setTurnstileSiteKey] = useState("")
  const [turnstileSecretKey, setTurnstileSecretKey] = useState("")
  const [showSecretKey, setShowSecretKey] = useState(false)
  const [loading, setLoading] = useState(false)
  const { toast } = useToast()


  useEffect(() => {
    fetchConfig()
  }, [])

  const fetchConfig = async () => {
    const res = await fetch("/api/config")
    if (res.ok) {
      const data = await res.json() as { 
        defaultRole: Exclude<Role, typeof ROLES.EMPEROR>,
        emailDomains: string,
        adminContact: string,
        maxEmails: string,
        attachmentRetentionMs?: number,
        attachmentMaxFileBytes?: number,
        attachmentMaxTotalBytes?: number,
        roleDomainsConfig?: {
          defaultDomains: string,
          roleDomains: {
            emperor: string,
            duke: string,
            knight: string,
            civilian: string,
          }
        },
        turnstile?: {
          enabled: boolean,
          siteKey: string,
          secretKey?: string
        }
      }
      setDefaultRole(data.defaultRole)
      setEmailDomains(data.roleDomainsConfig?.defaultDomains ?? data.emailDomains)
      setEmperorDomains(data.roleDomainsConfig?.roleDomains.emperor ?? "")
      setDukeDomains(data.roleDomainsConfig?.roleDomains.duke ?? "")
      setKnightDomains(data.roleDomainsConfig?.roleDomains.knight ?? "")
      setAdminContact(data.adminContact)
      setMaxEmails(data.maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString())
      setAttachmentRetentionMs(
        (data.attachmentRetentionMs ?? ATTACHMENT_LIMITS.DEFAULT_RETENTION_MS).toString()
      )
      const fileBytes =
        data.attachmentMaxFileBytes ?? ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_FILE_BYTES
      const totalBytes =
        data.attachmentMaxTotalBytes ?? ATTACHMENT_LIMITS.DEFAULT_MAX_STORED_TOTAL_BYTES
      setAttachmentMaxFileMb(String(Number((fileBytes / (1024 * 1024)).toFixed(2))))
      setAttachmentMaxTotalMb(String(Number((totalBytes / (1024 * 1024)).toFixed(2))))
      setTurnstileEnabled(Boolean(data.turnstile?.enabled))
      setTurnstileSiteKey(data.turnstile?.siteKey ?? "")
      setTurnstileSecretKey(data.turnstile?.secretKey ?? "")
    }
  }

  const handleSave = async () => {
    setLoading(true)
    try {
      const maxMbCap = ATTACHMENT_LIMITS.MAX_CONFIGURABLE_STORED_BYTES / (1024 * 1024)
      const parsedFileMb = Math.min(maxMbCap, Math.max(0, Number(attachmentMaxFileMb) || 0))
      const parsedTotalMb = Math.min(
        maxMbCap,
        Math.max(parsedFileMb, Number(attachmentMaxTotalMb) || 0)
      )
      const attachmentMaxFileBytes = Math.round(parsedFileMb * 1024 * 1024)
      const attachmentMaxTotalBytes = Math.round(parsedTotalMb * 1024 * 1024)

      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          defaultRole, 
          emailDomains,
          roleDomains: {
            emperor: emperorDomains,
            duke: dukeDomains,
            knight: knightDomains,
          },
          adminContact,
          maxEmails: maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS.toString(),
          attachmentRetentionMs: Number(attachmentRetentionMs),
          attachmentMaxFileBytes,
          attachmentMaxTotalBytes,
          turnstile: {
            enabled: turnstileEnabled,
            siteKey: turnstileSiteKey,
            secretKey: turnstileSecretKey
          }
        }),
      })

      if (!res.ok) throw new Error(t("saveFailed"))

      await refreshGlobalConfig()

      toast({
        title: t("saveSuccess"),
        description: t("saveSuccess"),
      })
    } catch (error) {
      toast({
        title: t("saveFailed"),
        description: error instanceof Error ? error.message : t("saveFailed"),
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="bg-background rounded-lg border-2 border-primary/20 p-6">
      <div className="flex items-center gap-2 mb-6">
        <Settings className="w-5 h-5 text-primary" />
        <h2 className="text-lg font-semibold">{t("title")}</h2>
      </div>

      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <span className="text-sm">{t("defaultRole")}:</span>
          <Select value={defaultRole} onValueChange={setDefaultRole}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ROLES.DUKE}>{tCard("roles.DUKE")}</SelectItem>
              <SelectItem value={ROLES.KNIGHT}>{tCard("roles.KNIGHT")}</SelectItem>
              <SelectItem value={ROLES.CIVILIAN}>{tCard("roles.CIVILIAN")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-3 rounded-lg border border-dashed border-primary/40 p-4">
          <div className="space-y-1">
            <Label className="text-sm font-medium">{t("defaultOpenDomains")}</Label>
            <Input
              value={emailDomains}
              onChange={(e) => setEmailDomains(e.target.value)}
              placeholder={t("emailDomainsPlaceholder")}
            />
            <p className="text-xs text-muted-foreground">{t("defaultOpenDomainsDescription")}</p>
          </div>

          <div className="grid gap-3 pt-1">
            <div className="text-xs font-medium text-muted-foreground">{t("roleDomainsTitle")}</div>
            <div className="flex items-center gap-4">
              <span className="text-sm w-16 shrink-0">{tCard("roles.KNIGHT")}:</span>
              <Input
                value={knightDomains}
                onChange={(e) => setKnightDomains(e.target.value)}
                placeholder={t("roleDomainsPlaceholder")}
              />
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm w-16 shrink-0">{tCard("roles.DUKE")}:</span>
              <Input
                value={dukeDomains}
                onChange={(e) => setDukeDomains(e.target.value)}
                placeholder={t("roleDomainsPlaceholder")}
              />
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm w-16 shrink-0">{tCard("roles.EMPEROR")}:</span>
              <Input
                value={emperorDomains}
                onChange={(e) => setEmperorDomains(e.target.value)}
                placeholder={t("roleDomainsPlaceholder")}
              />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm">{t("adminContact")}:</span>
          <div className="flex-1">
            <Input 
              value={adminContact}
              onChange={(e) => setAdminContact(e.target.value)}
              placeholder={t("adminContactPlaceholder")}
            />
          </div>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm">{t("maxEmails")}:</span>
          <div className="flex-1">
            <Input 
              type="number"
              min="1"
              max="100"
              value={maxEmails}
              onChange={(e) => setMaxEmails(e.target.value)}
              placeholder={`${EMAIL_CONFIG.MAX_ACTIVE_EMAILS}`}
            />
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-dashed border-primary/40 p-4">
          <div className="space-y-1">
            <div className="flex items-center gap-4">
              <span className="text-sm shrink-0">{t("attachmentRetention")}:</span>
              <Select value={attachmentRetentionMs} onValueChange={setAttachmentRetentionMs}>
                <SelectTrigger className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="3600000">{t("retention1h")}</SelectItem>
                  <SelectItem value="86400000">{t("retention24h")}</SelectItem>
                  <SelectItem value="259200000">{t("retention3d")}</SelectItem>
                  <SelectItem value="604800000">{t("retention7d")}</SelectItem>
                  <SelectItem value="-1">{t("retentionFollowEmail")}</SelectItem>
                  <SelectItem value="0">{t("retentionDisabled")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">{t("attachmentRetentionDescription")}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="space-y-1">
              <Label className="text-xs">{t("attachmentMaxFileMb")}</Label>
              <Input
                type="number"
                min="0"
                max="15"
                step="0.5"
                value={attachmentMaxFileMb}
                onChange={(e) => setAttachmentMaxFileMb(e.target.value)}
                disabled={attachmentRetentionMs === "0"}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t("attachmentMaxTotalMb")}</Label>
              <Input
                type="number"
                min="0"
                max="15"
                step="0.5"
                value={attachmentMaxTotalMb}
                onChange={(e) => setAttachmentMaxTotalMb(e.target.value)}
                disabled={attachmentRetentionMs === "0"}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("attachmentLimitWarning")}</p>
        </div>

        <div className="space-y-4 rounded-lg border border-dashed border-primary/40 p-4">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <Label htmlFor="turnstile-enabled" className="text-sm font-medium">
                {t("turnstile.enable")}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t("turnstile.enableDescription")}
              </p>
            </div>
            <Switch
              id="turnstile-enabled"
              checked={turnstileEnabled}
              onCheckedChange={setTurnstileEnabled}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="turnstile-site-key" className="text-sm font-medium">
              {t("turnstile.siteKey")}
            </Label>
            <Input
              id="turnstile-site-key"
              value={turnstileSiteKey}
              onChange={(e) => setTurnstileSiteKey(e.target.value)}
              placeholder={t("turnstile.siteKeyPlaceholder")}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="turnstile-secret-key" className="text-sm font-medium">
              {t("turnstile.secretKey")}
            </Label>
            <div className="relative">
              <Input
                id="turnstile-secret-key"
                type={showSecretKey ? "text" : "password"}
                value={turnstileSecretKey}
                onChange={(e) => setTurnstileSecretKey(e.target.value)}
                placeholder={t("turnstile.secretKeyPlaceholder")}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                onClick={() => setShowSecretKey((prev) => !prev)}
              >
                {showSecretKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("turnstile.secretKeyDescription")}
            </p>
          </div>
        </div>

        <Button 
          onClick={handleSave}
          disabled={loading}
          className="w-full"
        >
          {t("save")}
        </Button>
      </div>
    </div>
  )
} 
