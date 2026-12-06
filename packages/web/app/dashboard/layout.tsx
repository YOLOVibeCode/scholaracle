'use client';

import { useEffect, useMemo } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { Sidebar } from '@/components/dashboard/Sidebar';
import { UserMenu } from '@/components/dashboard/UserMenu';
import { DemoBanner } from '@/components/dashboard/DemoBanner';
import { ViewingAsBanner } from '@/components/dashboard/ViewingAsBanner';
import { StudentViewProvider } from '@/lib/contexts/StudentViewContext';
import { Button } from '@/components/ui/button';
import { authApi } from '@/lib/api/auth';

const STUDENT_VIEW_PATH = /^\/dashboard\/students\/([^/]+)\/view\/?/;

function getStudentIdFromPath(pathname: string): string | null {
  const match = pathname.match(STUDENT_VIEW_PATH);
  return match ? match[1] ?? null : null;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const studentIdFromPath = useMemo(() => getStudentIdFromPath(pathname ?? ''), [pathname]);

  useEffect(() => {
    authApi.initialize();
    const token = authApi.getToken();
    if (!token) {
      const search = typeof window !== 'undefined' ? window.location.search : '';
      // The section too (/dashboard/settings#phone from an email): it is where they meant to go.
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      const path = `${pathname ?? '/dashboard'}${search}${hash}`;
      const dest = path.startsWith('/') ? path : '/dashboard';
      router.push(`/login?redirect=${encodeURIComponent(dest)}`);
    }
  }, [router, pathname]);

  const handleLogout = async () => {
    await authApi.logout();
    router.push('/login');
  };

  const clearStudentView = () => {
    router.push('/dashboard');
  };

  return (
    <SidebarProvider>
      <StudentViewProvider
        studentIdFromPath={studentIdFromPath}
        onClear={clearStudentView}
      >
        <div className="flex min-h-screen w-full">
          <Sidebar />
          {/* min-w-0: without it this column grows to fit its widest line of text that does not
              wrap (a long title that should be cut short), and on a phone the whole page, header
              included, becomes wider than the screen. */}
          <div className="flex min-w-0 flex-1 flex-col" data-testid="dashboard-content">
            <header className="flex h-16 items-center gap-4 border-b px-4">
              <SidebarTrigger data-testid="mobile-menu-toggle" aria-label="Open navigation menu" />
              <div className="flex flex-1 items-center justify-end gap-4">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleLogout}
                  data-testid="button-logout"
                >
                  Logout
                </Button>
                <UserMenu />
              </div>
            </header>
            <DemoBanner />
            <ViewingAsBanner />
            <main className="flex flex-1 flex-col gap-4 p-4 md:p-6">{children}</main>
          </div>
        </div>
      </StudentViewProvider>
    </SidebarProvider>
  );
}

