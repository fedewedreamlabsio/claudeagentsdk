import { Outlet } from 'react-router-dom';

import MobileBottomNav from './MobileBottomNav.jsx';
import MobileHeader from './MobileHeader.jsx';

const MobileShell = () => (
  <div className="flex min-h-[100dvh] flex-col bg-slate-950 text-slate-100">
    <MobileHeader />
    <main className="flex min-h-0 flex-1 overflow-hidden">
      <Outlet />
    </main>
    <MobileBottomNav />
  </div>
);

export default MobileShell;
