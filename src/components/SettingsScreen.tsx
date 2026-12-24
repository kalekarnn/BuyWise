import {useEffect, useState} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  ALLOWED_EXTENSION_MODELS,
  DEFAULT_EXTENSION_MODEL,
  type ExtensionGeminiModel,
  type PublicExtensionSettings,
} from '@/src/background/storage';
import {
  getExtensionSettings,
  removeExtensionApiKey,
  saveExtensionApiKey,
  saveExtensionModel,
  testExtensionApiKey,
} from '@/src/services/agent';
import {isChromeExtensionRuntime} from '@/src/services/tabs';

interface SettingsScreenProps {
  onBack: () => void;
  onSettingsUpdated?: (settings: PublicExtensionSettings) => void;
}

const MODEL_LABELS: Record<ExtensionGeminiModel, string> = {
  'gemini-helium': 'gemini-helium (Gemini Flash — default)',
  'gemini-3.5-flash-lite': 'gemini-3.5-flash-lite (Flash Lite — faster/lower quota)',
};

export function SettingsScreen({onBack, onSettingsUpdated}: SettingsScreenProps) {
  const inExtension = isChromeExtensionRuntime();

  const [loading, setLoading] = useState(inExtension);
  const [settings, setSettings] = useState<PublicExtensionSettings>({
    hasKey: false,
    maskedKey: null,
    model: DEFAULT_EXTENSION_MODEL,
  });
  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!inExtension) {
      setLoading(false);
      return;
    }
    let mounted = true;
    getExtensionSettings()
      .then((loaded) => {
        if (!mounted) return;
        setSettings(loaded);
        onSettingsUpdated?.(loaded);
      })
      .catch((err) => {
        if (!mounted) return;
        setFeedback({
          tone: 'error',
          message: err instanceof Error ? err.message : 'Failed to load settings.',
        });
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [inExtension]);

  const handleSaveKey = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await saveExtensionApiKey(keyInput);
      setSettings(updated);
      setKeyInput('');
      setShowKey(false);
      onSettingsUpdated?.(updated);
      setFeedback({
        tone: 'success',
        message: `Saved Gemini API key (${updated.maskedKey ?? 'stored'}) locally in Chrome storage.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Could not save Gemini API key.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestKey = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const candidate = keyInput.trim() || undefined;
      const result = await testExtensionApiKey({
        apiKey: candidate,
        model: settings.model,
      });
      if (result.ok) {
        setFeedback({
          tone: 'success',
          message: candidate
            ? `Key verified with ${result.model}. Click Save key to store it locally.`
            : `Saved key verified with ${result.model}. Ready for live comparisons.`,
        });
      } else {
        setFeedback({
          tone: 'error',
          message: result.message,
        });
      }
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Could not test Gemini API key.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleRemoveKey = async () => {
    setRemoving(true);
    setFeedback(null);
    try {
      const updated = await removeExtensionApiKey();
      setSettings(updated);
      setKeyInput('');
      onSettingsUpdated?.(updated);
      setFeedback({
        tone: 'success',
        message: 'Removed Gemini API key from local Chrome storage.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Could not remove Gemini API key.',
      });
    } finally {
      setRemoving(false);
    }
  };

  const handleModelChange = async (nextModel: ExtensionGeminiModel) => {
    setFeedback(null);
    try {
      const saved = await saveExtensionModel(nextModel);
      const updated = {...settings, model: saved};
      setSettings(updated);
      onSettingsUpdated?.(updated);
      setFeedback({
        tone: 'success',
        message: `Model updated to ${saved}.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Could not update model.',
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#2DD4BF]" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold text-[#EDF3FA]">Extension settings</h2>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-lg border border-[#1E2F4F] bg-[#111C32] px-2.5 py-1.5 text-[11.5px] font-medium text-[#C8D6E8] hover:border-[#2A4068] hover:text-[#2DD4BF] transition-colors"
        >
          <ArrowLeft className="h-3 w-3" aria-hidden="true" />
          <span>Back</span>
        </button>
      </div>

      {!inExtension ? (
        <div className="rounded-xl border border-[#1E2F4F] bg-[#111C32] p-4 space-y-2 text-[12px] leading-[1.5] text-[#94A6BE]">
          <p className="font-medium text-[#EDF3FA]">Web preview mode</p>
          <p>
            API key storage uses <span className="font-mono text-[#CBD5E1]">chrome.storage.local</span>{' '}
            and activates when you load <span className="font-mono text-[#CBD5E1]">chrome-extension/</span>{' '}
            in Chrome. In web preview, comparisons use the built-in server route instead.
          </p>
        </div>
      ) : loading ? (
        <div className="flex items-center gap-2 rounded-xl border border-[#1E2F4F] bg-[#111C32] p-4 text-[12px] text-[#94A6BE]">
          <Loader2 className="h-4 w-4 animate-spin text-[#2DD4BF]" aria-hidden="true" />
          <span>Loading extension settings…</span>
        </div>
      ) : (
        <>
          <section className="space-y-3 rounded-xl border border-[#1E2F4F] bg-[#111C32] p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[12.5px] font-semibold text-[#EDF3FA]">Gemini API key</h3>
              <span
                className={`text-[11px] font-medium ${
                  settings.hasKey ? 'text-[#5EEAD4]' : 'text-amber-300'
                }`}
              >
                {settings.hasKey ? `Saved (${settings.maskedKey})` : 'Not configured'}
              </span>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="gemini-api-key-input" className="block text-[11.5px] text-[#94A6BE]">
                {settings.hasKey ? 'Enter a new key to replace it' : 'Paste your Gemini API key'}
              </label>
              <div className="relative flex items-center">
                <input
                  id="gemini-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={keyInput}
                  onChange={(event) => setKeyInput(event.target.value)}
                  placeholder="AIza..."
                  className="w-full rounded-lg border border-[#1E2F4F] bg-[#0A1120] py-2 pl-3 pr-9 font-mono text-[12px] text-[#EDF3FA] placeholder:text-[#5F7491] focus:border-[#2DD4BF] focus:outline-none focus:ring-2 focus:ring-[#2DD4BF]/25"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded text-[#7D92AE] hover:text-[#CBD5E1]"
                >
                  {showKey ? (
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={saving || !keyInput.trim()}
                onClick={() => void handleSaveKey()}
                className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                  saving || !keyInput.trim()
                    ? 'cursor-not-allowed border border-[#1E2F4F] bg-[#16233D] text-[#6B809C]'
                    : 'bg-[#14B8A6] text-[#041419] hover:bg-[#2DD4BF]'
                }`}
              >
                {saving ? 'Saving…' : 'Save key'}
              </button>

              <button
                type="button"
                disabled={testing || (!keyInput.trim() && !settings.hasKey)}
                onClick={() => void handleTestKey()}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  testing || (!keyInput.trim() && !settings.hasKey)
                    ? 'cursor-not-allowed border-[#1E2F4F] bg-[#0D1628] text-[#5F7491]'
                    : 'border-[#2DD4BF]/45 bg-[#102036] text-[#5EEAD4] hover:bg-[#162945]'
                }`}
              >
                {testing ? 'Testing…' : 'Test key'}
              </button>

              {settings.hasKey ? (
                <button
                  type="button"
                  disabled={removing}
                  onClick={() => void handleRemoveKey()}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-950/20 px-2.5 py-1.5 text-[11.5px] font-medium text-rose-200 hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>{removing ? 'Removing…' : 'Remove'}</span>
                </button>
              ) : null}
            </div>

            {feedback ? (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-lg border p-2.5 text-[11.5px] leading-[1.45] ${
                  feedback.tone === 'success'
                    ? 'border-[#2DD4BF]/35 bg-[#0E242E] text-[#99F6E4]'
                    : 'border-rose-500/35 bg-rose-950/25 text-rose-200'
                }`}
              >
                {feedback.tone === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2DD4BF]" aria-hidden="true" />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
                )}
                <p className="break-words">{feedback.message}</p>
              </div>
            ) : null}
          </section>

          <section className="space-y-2 rounded-xl border border-[#1E2F4F] bg-[#111C32] p-4">
            <label
              htmlFor="extension-model-select"
              className="block text-[12.5px] font-semibold text-[#EDF3FA]"
            >
              Gemini model
            </label>
            <select
              id="extension-model-select"
              value={settings.model}
              onChange={(event) =>
                void handleModelChange(event.target.value as ExtensionGeminiModel)
              }
              className="w-full rounded-lg border border-[#1E2F4F] bg-[#0A1120] px-3 py-2 text-[12px] text-[#EDF3FA] focus:border-[#2DD4BF] focus:outline-none focus:ring-2 focus:ring-[#2DD4BF]/25"
            >
              {ALLOWED_EXTENSION_MODELS.map((modelId) => (
                <option key={modelId} value={modelId}>
                  {MODEL_LABELS[modelId]}
                </option>
              ))}
            </select>
          </section>

          <p className="px-1 text-[11px] leading-[1.5] text-[#7D92AE]">
            Your key is stored locally inside Chrome using{' '}
            <span className="font-mono text-[#94A6BE]">chrome.storage.local</span> and is never
            bundled into the extension build, logged, or sent to any local or third-party server.
            Requests go directly from the background service worker to{' '}
            <span className="font-mono text-[#94A6BE]">generativelanguage.googleapis.com</span>.
          </p>
        </>
      )}
    </div>
  );
}
