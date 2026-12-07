import { useState } from "react";
import { Loader2, RefreshCw, Save, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useConfirm } from "@/components/common/ConfirmDialog";
import { Field } from "@/components/common/Field";
import { ErrorState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApiQuery } from "@/hooks/useApiQuery";
import { authorizedDelete, authorizedPut } from "@/lib/auth-session";

type Source = "db" | "env" | "default" | null;

interface Config {
  key: { set: boolean; source: Source; hint: string | null };
  model: string;
  modelSource: Source;
  defaultModel: string;
}

interface SaveResult extends Config {
  /** true — Gemini kalitni tasdiqladi; false — tekshirib bo‘lmadi (tarmoq); null — kalit yuborilmadi. */
  verified: boolean | null;
}

/** AI (Gemini) ulanishi: kalit bazada shifrlanadi va brauzerga qaytarilmaydi. O‘qituvchilar uchun test generatsiyasi shuni ishlatadi. */
export function AiConfigCard() {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirm();
  const query = useApiQuery<Config>("/system/ai-config");
  const [apiKey, setApiKey] = useState("");
  // null = foydalanuvchi tegmagan: serverdagi qiymat ko‘rsatiladi.
  const [modelDraft, setModelDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "clear" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const config = query.data;
  const model = modelDraft ?? config?.model ?? "";
  const dirty =
    apiKey.trim() !== "" ||
    (modelDraft !== null && modelDraft.trim() !== (config?.model ?? ""));

  async function run<T>(
    kind: NonNullable<typeof busy>,
    action: () => Promise<T>,
  ): Promise<T | null> {
    setBusy(kind);
    setError("");
    setNotice("");
    try {
      return await action();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : t("systemSettings.ai.failed"),
      );
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    const body: Record<string, unknown> = {};
    if (apiKey.trim()) body.apiKey = apiKey.trim();
    if (modelDraft !== null) body.model = modelDraft.trim();
    const result = await run("save", () =>
      authorizedPut<SaveResult>("/system/ai-config", body),
    );
    if (!result) return;
    setApiKey("");
    setModelDraft(null);
    setNotice(
      result.verified === false
        ? t("systemSettings.ai.savedUnverified")
        : t("systemSettings.ai.saved"),
    );
    query.retry();
  }

  async function clearKey() {
    if (
      !(await confirm({
        title: t("systemSettings.ai.clearTitle"),
        description: t("systemSettings.ai.clearText"),
        confirmLabel: t("systemSettings.ai.clear"),
        destructive: true,
      }))
    )
      return;
    if (await run("clear", () => authorizedDelete("/system/ai-config/key"))) {
      setNotice(t("systemSettings.ai.cleared"));
      query.retry();
    }
  }

  const sourceLabel = (source: Source) =>
    source ? t(`systemSettings.ai.source.${source}`) : "";

  return (
    <section
      aria-labelledby="ai-title"
      className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm sm:p-5"
    >
      {dialog}
      <div className="min-w-0">
        <h2 id="ai-title" className="font-heading text-base font-bold">
          {t("systemSettings.ai.title")}
        </h2>
        <p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">
          {t("systemSettings.ai.description")}
        </p>
      </div>

      {query.loading && !config && <LoadingState />}
      {query.error && !config && (
        <ErrorState message={query.error} onRetry={query.retry} />
      )}

      {config && (
        <div className="space-y-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("systemSettings.ai.key")}
              </dt>
              <dd className="mt-1 flex flex-wrap items-center gap-2">
                <StatusBadge tone={config.key.set ? "success" : "warning"}>
                  {config.key.set
                    ? t("systemSettings.ai.set")
                    : t("systemSettings.ai.notSet")}
                </StatusBadge>
                {config.key.hint && (
                  <span className="text-xs text-muted-foreground">
                    {config.key.hint}
                  </span>
                )}
                {config.key.source && (
                  <span className="text-xs text-muted-foreground">
                    ({sourceLabel(config.key.source)})
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("systemSettings.ai.model")}
              </dt>
              <dd className="mt-1 text-xs">
                {config.model}{" "}
                <span className="text-muted-foreground">
                  ({sourceLabel(config.modelSource)})
                </span>
              </dd>
            </div>
          </dl>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("systemSettings.ai.newKey")} htmlFor="ai-key">
              <Input
                id="ai-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="AIza…"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
              />
            </Field>
            <Field
              label={t("systemSettings.ai.model")}
              htmlFor="ai-model"
              hint={t("systemSettings.ai.modelHint", {
                model: config.defaultModel,
              })}
            >
              <Input
                id="ai-model"
                autoComplete="off"
                spellCheck={false}
                placeholder={config.defaultModel}
                value={model}
                onChange={(event) => setModelDraft(event.target.value)}
              />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("systemSettings.ai.hint")}
          </p>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy !== null || !dirty}
              onClick={() => void save()}
            >
              {busy === "save" ? (
                <Loader2 aria-hidden="true" className="animate-spin" />
              ) : (
                <Save aria-hidden="true" />
              )}
              {t("systemSettings.ai.save")}
            </Button>
            {config.key.source === "db" && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => void clearKey()}
              >
                <Trash2 aria-hidden="true" />
                {t("systemSettings.ai.clear")}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("systemSettings.ai.refresh")}
              disabled={busy !== null}
              onClick={query.retry}
            >
              <RefreshCw aria-hidden="true" />
            </Button>
          </div>

          {notice && (
            <p
              role="status"
              className="text-xs text-emerald-600 dark:text-emerald-400"
            >
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
