import {createRoot} from 'react-dom/client';
import {SidePanelShell} from './components/SidePanelShell';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <div className="h-screen w-full overflow-hidden bg-[#0A1120]">
    <SidePanelShell />
  </div>
);
