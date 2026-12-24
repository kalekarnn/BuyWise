import {useState} from 'react';
import {Check, Copy} from 'lucide-react';
import {SUPPORTED_SITES} from '@/src/config/supportedSites';

const BUILD_COMMANDS = `npm install
npm run build`;

const ARCHITECTURE_MODULES = [
  {
    path: 'public/manifest.json',
    role: 'Manifest V3 definition, minimal permissions, and side panel entry.',
  },
  {
    path: 'src/background/serviceWorker.ts',
    role: 'Opens the side panel when the user clicks the extension icon.',
  },
  {
    path: 'src/config/supportedSites.ts',
    role: 'Amazon India and Flipkart domain rules and product URL matchers.',
  },
  {
    path: 'src/services/tabs.ts',
    role: 'Live chrome.tabs query and lifecycle listener scoped to host permissions.',
  },
  {
    path: 'server.ts · server/config.ts',
    role: 'Express proxy calling Gemini via @google/genai with restricted CORS and timeouts.',
  },
  {
    path: 'src/services/agent/',
    role: 'Multi-turn tool-calling loop, declarations, scope validator, and proxy client.',
  },
  {
    path: 'src/services/extractors/',
    role: 'Amazon India and Flipkart DOM extraction adapters and normalizers.',
  },
  {
    path: 'src/services/tools/',
    role: 'Seven typed tools with JSON schemas, deterministic scoring, validation, and error handling.',
  },
  {
    path: 'src/demo/',
    role: 'Clearly labeled synthetic fixtures and scripted turn driver for repeatable Demo Mode.',
  },
  {
    path: 'tests/',
    role: 'Unit tests for extraction, scoring, validation, edge cases, CORS, and agent loop.',
  },
  {
    path: 'src/components/',
    role: 'Side panel views, recommendation card, product cards, and comparison table.',
  },
];

export function SetupGuidePanel() {
  const [copied, setCopied] = useState(false);

  const handleCopyCommands = async () => {
    try {
      await navigator.clipboard.writeText(BUILD_COMMANDS);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-10 px-6 py-10 lg:px-10 lg:py-12">
      <section className="space-y-3">
        <p className="text-[12px] font-medium text-[#5EEAD4]">
          Manifest V3 Extension · Multi-Turn Gemini Tool Agent
        </p>
        <h2 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#F1F5FA] lg:text-[32px]">
          Build BuyWise Agent and load it in Chrome
        </h2>
        <p className="max-w-xl text-[15px] leading-[1.6] text-[#9EB0C8]">
          The side panel on the right is the real React interface that compiles into{' '}
          <span className="font-mono text-[13px] text-[#DCE6F2]">dist/sidepanel.html</span>. Because
          this browser preview cannot access <span className="font-mono text-[13px] text-[#DCE6F2]">chrome.tabs</span>,
          no mock product rows are displayed. Load the unpacked build in Chrome to detect your real
          shopping tabs.
        </p>
      </section>

      <section aria-labelledby="install-steps-heading" className="space-y-5 border-t border-[#1E2F4F] pt-8">
        <div className="flex items-center justify-between gap-4">
          <h3 id="install-steps-heading" className="text-[16px] font-semibold text-[#EDF3FA]">
            Build and load unpacked
          </h3>
          <button
            type="button"
            onClick={() => void handleCopyCommands()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2F4F] bg-[#111C32] px-3 py-1.5 text-[12px] font-medium text-[#C8D6E8] transition-colors hover:border-[#2A4068] hover:text-[#2DD4BF] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#2DD4BF]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy commands</span>
              </>
            )}
          </button>
        </div>

        <pre className="overflow-x-auto rounded-xl border border-[#1E2F4F] bg-[#060B16] p-4 font-mono text-[13px] leading-[1.7] text-[#5EEAD4]">
          <code>{BUILD_COMMANDS}</code>
        </pre>

        <ol className="divide-y divide-[#1E2F4F] text-[14px] leading-[1.55] text-[#C8D6E8]">
          <li className="flex items-baseline gap-3.5 py-3">
            <span className="font-mono text-[12px] tabular-nums text-[#5EEAD4] shrink-0">01.</span>
            <span>
              Open <span className="font-mono text-[12.5px] text-[#EDF3FA]">chrome://extensions</span>{' '}
              in Google Chrome.
            </span>
          </li>
          <li className="flex items-baseline gap-3.5 py-3">
            <span className="font-mono text-[12px] tabular-nums text-[#5EEAD4] shrink-0">02.</span>
            <span>
              Enable <strong className="font-medium text-[#EDF3FA]">Developer mode</strong> using the
              toggle in the top-right corner.
            </span>
          </li>
          <li className="flex items-baseline gap-3.5 py-3">
            <span className="font-mono text-[12px] tabular-nums text-[#5EEAD4] shrink-0">03.</span>
            <span>
              Click <strong className="font-medium text-[#EDF3FA]">Load unpacked</strong> and select
              the generated <span className="font-mono text-[12.5px] text-[#EDF3FA]">dist/</span>{' '}
              folder.
            </span>
          </li>
          <li className="flex items-baseline gap-3.5 py-3">
            <span className="font-mono text-[12px] tabular-nums text-[#5EEAD4] shrink-0">04.</span>
            <span>
              Start the local proxy with <span className="font-mono text-[12.5px] text-[#EDF3FA]">npm run dev</span>{' '}
              and add your unpacked <span className="font-mono text-[12.5px] text-[#EDF3FA]">chrome-extension://&lt;id&gt;</span>{' '}
              origin to <span className="font-mono text-[12.5px] text-[#EDF3FA]">ALLOWED_ORIGINS</span> in <span className="font-mono text-[12.5px] text-[#EDF3FA]">.env</span>.
            </span>
          </li>
        </ol>
      </section>

      <section aria-labelledby="permissions-heading" className="grid gap-6 border-t border-[#1E2F4F] pt-8 sm:grid-cols-2">
        <div className="space-y-3">
          <h3 id="permissions-heading" className="text-[15px] font-semibold text-[#EDF3FA]">
            Minimal permissions
          </h3>
          <dl className="divide-y divide-[#1E2F4F] border-y border-[#1E2F4F] text-[13px]">
            <div className="py-2.5 space-y-0.5">
              <dt className="font-mono text-[12px] text-[#5EEAD4]">sidePanel · scripting</dt>
              <dd className="text-[#94A6BE]">
                Opens the side panel and injects DOM extraction adapters only on selected shopping
                tabs.
              </dd>
            </div>
            <div className="py-2.5 space-y-0.5">
              <dt className="font-mono text-[12px] text-[#5EEAD4]">host_permissions</dt>
              <dd className="text-[#94A6BE]">
                Scoped only to <span className="font-mono text-[12px] text-[#C8D6E8]">amazon.in</span>{' '}
                and <span className="font-mono text-[12px] text-[#C8D6E8]">flipkart.com</span>. No
                broad <span className="font-mono text-[12px] text-[#C8D6E8]">tabs</span> permission
                requested.
              </dd>
            </div>
          </dl>
        </div>

        <div className="space-y-3">
          <h3 className="text-[15px] font-semibold text-[#EDF3FA]">Supported product URLs</h3>
          <dl className="divide-y divide-[#1E2F4F] border-y border-[#1E2F4F] text-[13px]">
            {SUPPORTED_SITES.map((site) => (
              <div key={site.id} className="py-2.5 space-y-0.5">
                <dt className="font-medium text-[#E6EDF7]">{site.name}</dt>
                <dd className="font-mono text-[12px] text-[#8EA0B8]">
                  {site.shortName}
                  {site.exampleProductPath}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section aria-labelledby="architecture-heading" className="space-y-3 border-t border-[#1E2F4F] pt-8">
        <h3 id="architecture-heading" className="text-[15px] font-semibold text-[#EDF3FA]">
          Modular structure
        </h3>
        <div className="divide-y divide-[#1E2F4F] border-y border-[#1E2F4F]">
          {ARCHITECTURE_MODULES.map((item) => (
            <div
              key={item.path}
              className="grid gap-1 py-2.5 sm:grid-cols-[220px_1fr] sm:items-baseline sm:gap-4"
            >
              <code className="font-mono text-[12px] text-[#5EEAD4]">{item.path}</code>
              <span className="text-[13px] leading-[1.45] text-[#9EB0C8]">{item.role}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
