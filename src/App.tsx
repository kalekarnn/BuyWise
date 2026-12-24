import {SetupGuidePanel} from '@/src/components/SetupGuidePanel';
import {SidePanelShell} from '@/src/components/SidePanelShell';
import {isChromeExtensionRuntime} from '@/src/services/tabs';

export default function App() {
  const isExtension = isChromeExtensionRuntime();

  // Inside the Chrome side panel, render only the pure side panel workspace.
  if (isExtension) {
    return (
      <div className="h-screen w-full overflow-hidden bg-[#0A1120]">
        <SidePanelShell />
      </div>
    );
  }

  // In standalone browser preview, pair the live side panel frame with setup instructions
  // so the desktop viewport stays balanced and honest (no fake product tabs).
  return (
    <div className="min-h-screen w-full bg-[#060B16] text-[#E6EDF7] lg:grid lg:h-screen lg:grid-cols-[1fr_420px] lg:overflow-hidden">
      <div className="order-2 border-t border-[#1E2F4F] bg-[#0A1120] lg:order-1 lg:overflow-y-auto lg:border-t-0 lg:border-r">
        <SetupGuidePanel />
      </div>

      <aside
        aria-label="BuyWise Agent side panel preview"
        className="order-1 h-[680px] w-full bg-[#0A1120] lg:order-2 lg:h-screen"
      >
        <SidePanelShell />
      </aside>
    </div>
  );
}
