'use client';
// app/admin/layout.tsx
import { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import AdminSidebar from '@/components/admin/AdminSidebar';
import AdminHeader from '@/components/admin/AdminHeader';
import NewOrderNotification from '@/components/admin/NewOrderNotification';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isPos = pathname === '/admin/pos';
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopHidden, setDesktopHidden] = useState(false);
  useEffect(() => { try { setDesktopHidden(localStorage.getItem('chrish-sidebar-hidden') === 'true'); } catch {} }, []);
  const toggleSidebar = () => {
    if (window.matchMedia('(min-width: 1024px)').matches) {
      setDesktopHidden(prev => { const next = !prev; try { localStorage.setItem('chrish-sidebar-hidden', String(next)); } catch {} return next; });
    } else setSidebarOpen(prev => !prev);
  };

  return (
    <div className={`flex bg-gray-50 ${isPos ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'}`}>
      <AdminSidebar isOpen={sidebarOpen} desktopHidden={desktopHidden} fixedHeight={isPos} onClose={() => setSidebarOpen(false)} />
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <AdminHeader onMenuOpen={toggleSidebar} desktopHidden={desktopHidden} />
        <main className={`flex-1 min-h-0 ${isPos ? 'p-0 overflow-hidden' : 'p-6 lg:p-8 overflow-auto'}`}>
          {children}
        </main>
      </div>
      <NewOrderNotification />
    </div>
  );
}
