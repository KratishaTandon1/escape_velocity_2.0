"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Save, Send, XCircle } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { SUPPORTED_LANGUAGES, type WebhookFormat } from "@/lib/types";
import { buildWebhookPayload } from "@/lib/webhooks";

export default function SettingsPage() {
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookFormat, setWebhookFormat] = useState<WebhookFormat>("generic");
  const [defaultLanguage, setDefaultLanguage] = useState("en");
  const [defaultName, setDefaultName] = useState("You");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    statusCode: number | null;
    attempts: number;
    responseBody: string;
  } | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        if (data?.settings) {
          setWebhookUrl(data.settings.webhookUrl || "");
          setWebhookFormat(data.settings.webhookFormat || "generic");
          setDefaultLanguage(data.settings.defaultLanguage || "en");
          setDefaultName(data.settings.defaultName || "You");
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          webhookUrl,
          webhookFormat,
          defaultLanguage,
          defaultName,
        }),
      });
      if (!res.ok) throw new Error("Failed to save settings");
      setStatusMsg("Settings saved.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const testWebhook = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/webhooks/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookUrl, format: webhookFormat }),
      });
      const data = await res.json();
      setTestResult({
        success: Boolean(data.success),
        statusCode: data.statusCode ?? null,
        attempts: data.attempts ?? 1,
        responseBody: data.responseBody || data.error || "",
      });
    } finally {
      setTesting(false);
    }
  };

  const previewPayload = buildWebhookPayload(webhookFormat, {
    meetingId: "mtg_preview",
    meetingTitle: "Q2 Pricing & Launch Sync",
    meetingUrl: "https://callnotes.example.com/n/demoToken123456789012",
    actionItem: {
      id: "ai_sample",
      meetingId: "mtg_preview",
      task: "Publish Deepgram latency benchmarks",
      owner: "Speaker 2",
      dueDate: "Thursday, May 14th",
      timestampMs: 10500,
      timestampLabel: "00:10",
      completed: false,
    },
  });

  return (
    <div className="min-h-screen bg-[var(--bg-page)]">
      <Navbar />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Workspace Settings
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Configure action-item tracker webhooks and recording defaults.
        </p>

        {loading ? (
          <div className="mt-8 flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading settings...
          </div>
        ) : (
          <form
            onSubmit={save}
            className="mt-6 space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Default Speaker Name
                </label>
                <input
                  value={defaultName}
                  onChange={(e) => setDefaultName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Default Language
                </label>
                <select
                  value={defaultLanguage}
                  onChange={(e) => setDefaultLanguage(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Action Item Tracker Webhook
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Push action items directly to Jira, Azure DevOps, or a custom webhook endpoint with
                automatic retries.
              </p>

              <div className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Webhook URL
                  </label>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://hooks.example.com/callnotes"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Payload Format
                  </label>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: "generic", label: "Generic JSON" },
                        { id: "jira", label: "Jira Issue" },
                        { id: "azure_devops", label: "Azure DevOps" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setWebhookFormat(opt.id)}
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                          webhookFormat === opt.id
                            ? "border-indigo-600 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/50 dark:text-indigo-200"
                            : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Payload Preview
                  </p>
                  <pre className="mt-1.5 max-h-48 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                    {JSON.stringify(previewPayload, null, 2)}
                  </pre>
                </div>
              </div>
            </div>

            {testResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                  testResult.success
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                    : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                }`}
              >
                {testResult.success ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                )}
                <div>
                  <p className="font-semibold">
                    {testResult.success ? "Webhook succeeded" : "Webhook failed"} (HTTP{" "}
                    {testResult.statusCode ?? "N/A"} · {testResult.attempts} attempt(s))
                  </p>
                  {testResult.responseBody && (
                    <p className="mt-0.5 font-mono opacity-80">{testResult.responseBody}</p>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={testWebhook}
                disabled={testing || !webhookUrl.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Send className="h-3.5 w-3.5" />
                {testing ? "Testing..." : "Test webhook"}
              </button>

              <div className="flex items-center gap-3">
                {statusMsg && (
                  <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    {statusMsg}
                  </span>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {saving ? "Saving..." : "Save settings"}
                </button>
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
