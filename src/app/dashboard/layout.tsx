'use client';

import Link from 'next/link';
import { ChevronDown, LogOut, Menu } from 'lucide-react';
import { useAuth, useUser } from '@/lib/supabase/hooks';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useState, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { DueDateAlert } from '@/components/dashboard/due-date-alert';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Logo } from '@/components/logo';
import { useUserProfile } from '@/hooks/useUserProfile';
import { NotificationBell } from '@/components/dashboard/notification-bell';
import { MessagesDrawer } from '@/components/dashboard/messages-drawer';
import { StaffMessageFab } from '@/components/dashboard/staff-message-fab';
import { EscalationModal } from '@/components/dashboard/escalation-modal';
import { SendTodayReminder } from '@/components/dashboard/priority/send-today-reminder';
import { RecountRequestPopup } from '@/components/dashboard/recount-request-popup';
import { HandoverWatchPopup } from '@/components/dashboard/chatbot/handover-watch-popup';
import { StaffTaskPopup } from '@/components/dashboard/tasks/staff-task-popup';

const RtsDecisionPopup = dynamic(() => import('@/components/dashboard/customer-returns/rts-decision-popup').then((m) => m.RtsDecisionPopup), { ssr: false });
const BusSfPopup = dynamic(() => import('@/components/dashboard/bus-shipping/bus-sf-popup').then((m) => m.BusSfPopup), { ssr: false });
const SupplierStockPopup = dynamic(() => import('@/components/dashboard/supplier-stock/supplier-stock-popup').then((m) => m.SupplierStockPopup), { ssr: false });
const ShipHoldPopup = dynamic(() => import('@/components/dashboard/ship-holds/ship-hold-popup').then((m) => m.ShipHoldPopup), { ssr: false });
const ChatFollowupPopup = dynamic(() => import('@/components/dashboard/chatbot/chat-followup-popup').then((m) => m.ChatFollowupPopup), { ssr: false });
const SalesMessengerDeskPill = dynamic(() => import('@/components/dashboard/messenger-ai/sales-messenger-desk-pill').then((m) => m.SalesMessengerDeskPill), { ssr: false });
import { FloatingPillStackProvider } from '@/components/dashboard/floating-pill-stack';
import { MessengerAiCheckPopup } from '@/components/dashboard/messenger-ai/messenger-ai-check-popup';
import { AiChecksNavBadge } from '@/components/dashboard/messenger-ai/ai-checks-nav-badge';
import { ChatbotShadowScanTicker } from '@/components/dashboard/chatbot/chatbot-shadow-scan-ticker';
import { TasksNavBadge } from '@/components/dashboard/tasks/tasks-nav-badge';
import { InventoryGuardianAlertModal } from '@/components/dashboard/inventory/InventoryGuardianAlertModal';
import { InventoryGuardianTrigger } from '@/components/dashboard/inventory/InventoryGuardianTrigger';
import { InventoryGuardianProvider } from '@/hooks/useInventoryGuardian';
import { buildDashboardNavLinks } from '@/components/dashboard/dashboard-nav-links';
import { HideDuringTour, TourProvider } from '@/components/demo/tour-context';
import { SpotlightTour } from '@/components/demo/spotlight-tour';
import { DemoBanner } from '@/components/demo/demo-banner';
import { ReportBotButton } from '@/components/dashboard/chatbot/ReportBotButton';
import { ThemeDropdownItems, ThemeToggle } from '@/components/theme-toggle';
import { openMessengerDesk } from '@/lib/messenger-ai/messenger-desk';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = useAuth();
  const { user, isUserLoading } = useUser();
  const { userProfile } = useUserProfile();
  const router = useRouter();
  const pathname = usePathname();

  const [openInventory, setOpenInventory] = useState(false);
  const [openAccounting, setOpenAccounting] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // The 🔔 / 💬 / shield icons live in the sidebar on desktop and in the top bar on
  // phones. Mount only the visible copy — the hidden one still fetched data and
  // fought the visible one over the same live-update channel.
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);

  useEffect(() => {
    const mql = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => mql.removeEventListener?.('change', update);
  }, []);

  const roles = useMemo(() => userProfile?.roles || [], [userProfile]);
  
  const isManagement = useMemo(() => roles.some(r => ['owner', 'admin'].includes(String(r).toLowerCase())), [roles]);
  const isSales = useMemo(() => roles.some(r => String(r).toLowerCase() === 'sales'), [roles]);
  const isInventory = useMemo(() => roles.some(r => String(r).toLowerCase() === 'inventory'), [roles]);
  const isCashier = useMemo(() => roles.some(r => String(r).toLowerCase() === 'cashier'), [roles]);

  const navLinks = useMemo(
    () =>
      buildDashboardNavLinks({
        isManagement,
        isSales,
        isInventory,
        isCashier,
        openInventory,
        setOpenInventory,
        openAccounting,
        setOpenAccounting,
      }),
    [isManagement, isSales, isInventory, isCashier, openInventory, openAccounting]
  );

  useEffect(() => {
    const isTopLevelInventoryRoute =
      pathname === '/dashboard/inventory/supplier-stock' ||
      pathname === '/dashboard/inventory/recount' ||
      pathname === '/dashboard/inventory/my-activity';
    if (pathname.startsWith('/dashboard/inventory') && !isTopLevelInventoryRoute) {
      setOpenInventory(true);
    }
    if (pathname.startsWith('/dashboard/accounting')) {
      setOpenAccounting(true);
    }
    
    // Close mobile menu on navigation
    setIsMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!isUserLoading && !user) {
      router.replace('/');
    }
  }, [user, isUserLoading, router]);

  const handleLogout = () => {
    auth.signOut();
  };

  if (isUserLoading || !user) {
    return <div className="flex items-center justify-center min-h-screen bg-background">Loading...</div>
  }

  const renderNavLinks = (isMobile = false) => {
    return navLinks.map((link) => {
      const Icon = link.icon;

      if ('subItems' in link && link.subItems) {
        const isParentActive = link.subItems.some(sub => pathname === sub.href);
        return (
          <Collapsible key={link.id} open={link.isOpen} onOpenChange={link.setIsOpen}>
            <CollapsibleTrigger
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sidebar-foreground transition-all hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                isParentActive && 'bg-sidebar-accent text-sidebar-accent-foreground',
                isMobile && 'mx-[-0.65rem] gap-4 rounded-xl'
              )}
            >
              <Icon className={isMobile ? 'h-5 w-5' : 'h-4 w-4'} />
              {link.label}
              <ChevronDown className={cn(
                "ml-auto h-4 w-4 transition-transform",
                link.isOpen && "rotate-180"
              )} />
            </CollapsibleTrigger>
            <CollapsibleContent className="pl-7 pt-2 space-y-1">
              {link.subItems.map(subLink => {
                const SubIcon = subLink.icon;
                const isSubActive = pathname === subLink.href;
                return (
                  <Link
                    key={subLink.href}
                    href={subLink.href}
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground transition-all hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                      isSubActive && 'bg-sidebar-accent text-sidebar-accent-foreground',
                    )}
                  >
                    <SubIcon className="h-4 w-4" />
                    {subLink.label}
                  </Link>
                )
              })}
            </CollapsibleContent>
          </Collapsible>
        )
      }

      if ('action' in link && link.action === 'open_messenger_desk') {
        return (
          <button
            key={link.id}
            type="button"
            data-tour={isMobile ? undefined : link.tourId}
            onClick={() => {
              setIsMobileMenuOpen(false);
              openMessengerDesk();
            }}
            className={cn(
              'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sidebar-foreground transition-all hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              isMobile && 'mx-[-0.65rem] gap-4 rounded-xl'
            )}
          >
            <Icon className={isMobile ? 'h-5 w-5' : 'h-4 w-4'} />
            {link.label}
            {link.badge === 'ai_checks' && <AiChecksNavBadge includeFollowups />}
          </button>
        );
      }

      if (!('href' in link) || !link.href) return null;
      const isActive = pathname === link.href;
      return (
        <Link
          key={link.href}
          href={link.href}
          data-tour={isMobile ? undefined : link.tourId}
          className={cn(
            'flex items-center gap-3 rounded-lg px-3 py-2 text-sidebar-foreground transition-all',
            isActive
              ? 'bg-sidebar-accent text-sidebar-accent-foreground'
              : 'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
            isMobile && 'mx-[-0.65rem] gap-4 rounded-xl'
          )}
        >
          <Icon className={isMobile ? 'h-5 w-5' : 'h-4 w-4'} />
          {link.label}
          {'badge' in link && link.badge === 'ai_checks' && <AiChecksNavBadge />}
          {'badge' in link && (link.badge === true || link.badge === 'tasks') && <TasksNavBadge />}
        </Link>
      );
    });
  }

  return (
    <TourProvider>
    <InventoryGuardianProvider>
      <SpotlightTour />
      <HideDuringTour>
        <FloatingPillStackProvider>
          <DueDateAlert />
          <StaffMessageFab />
          <EscalationModal />
          <SendTodayReminder />
          {/* Owner asked Jas to count products: sticky until counted (Jas accounts only). */}
          <RecountRequestPopup />
          {(isManagement || isSales) && (
            <>
              <RtsDecisionPopup />
              <BusSfPopup />
              <SupplierStockPopup />
              <ShipHoldPopup />
              {/* Interested customers who went quiet: follow up inside Facebook's 24-hour window. */}
              <ChatFollowupPopup />
              <Suspense fallback={null}>
                <SalesMessengerDeskPill />
              </Suspense>
            </>
          )}
          <HandoverWatchPopup />
          <StaffTaskPopup />
          {/* Suspense: the pop-up reads the URL to stay hidden on Tasks, Approval Queue, and legacy ?tab=ai-checks redirects. */}
          <Suspense fallback={null}>
            <MessengerAiCheckPopup />
          </Suspense>
          <InventoryGuardianAlertModal />
        </FloatingPillStackProvider>
      </HideDuringTour>
      <ChatbotShadowScanTicker />
      <div className="grid min-h-screen w-full md:grid-cols-[220px_1fr] lg:grid-cols-[280px_1fr] print:block">
        <div className="hidden border-r bg-sidebar md:block print:hidden">
          <div className="flex h-full max-h-screen flex-col gap-2">
            <div className="flex h-14 items-center border-b border-sidebar-border px-4 lg:h-[60px] lg:px-6">
              <Link href="/" className="flex items-center gap-2 font-semibold text-sidebar-foreground">
                <Logo className="h-6 w-6" />
                <span className="font-headline">NegosyantengPinoy.Ph</span>
              </Link>
              {isDesktop === true && (
                <div className="ml-auto flex items-center gap-1">
                  <InventoryGuardianTrigger />
                  <MessagesDrawer />
                  <NotificationBell />
                </div>
              )}
          </div>
          <div className="flex-1 overflow-y-auto">
            <nav data-tour="sidebar-nav" className="grid items-start px-2 text-sm font-medium lg:px-4 pb-4">
              {renderNavLinks()}
            </nav>
          </div>
        </div>
      </div>
      <div className="flex flex-col print:block">
        <header className="flex h-14 items-center gap-4 border-b bg-muted/40 px-4 lg:h-[60px] lg:px-6 print:hidden">
          <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
            <SheetTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="shrink-0 md:hidden"
              >
                <Menu className="h-5 w-5" />
                <span className="sr-only">Toggle navigation menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="flex flex-col bg-sidebar text-sidebar-foreground border-sidebar-border w-80 sm:w-96 p-0 overflow-y-auto">
              <div className="flex h-14 items-center border-b border-sidebar-border px-4 mb-4 mt-4 shrink-0">
                <Link
                  href="#"
                  className="flex items-center gap-2 text-lg font-semibold text-sidebar-foreground"
                >
                  <Logo className="h-6 w-6" />
                  <span className="font-headline">NegosyantengPinoy.Ph</span>
                </Link>
              </div>
              <nav className="grid gap-2 text-lg font-medium px-4 pb-32">
                {renderNavLinks(true)}
              </nav>
            </SheetContent>
          </Sheet>
          <div className="w-full flex-1">
          </div>
          <ThemeToggle />
          <ReportBotButton />
          {isDesktop === false && (
            <div className="flex items-center gap-1 md:hidden mr-2">
              <InventoryGuardianTrigger />
              <MessagesDrawer />
              <NotificationBell />
            </div>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" size="icon" className="rounded-full">
                <Avatar>
                  {user.photoURL ? (
                    <AvatarImage src={user.photoURL} alt="User avatar" />
                  ) : (
                    <AvatarFallback>
                      {user.email ? user.email.charAt(0).toUpperCase() : 'U'}
                    </AvatarFallback>
                  )}
                </Avatar>
                <span className="sr-only">Toggle user menu</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{user.email}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <ThemeDropdownItems />
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                  <Link href="/dashboard/settings">Settings</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleLogout}>
                <LogOut className="mr-2 h-4 w-4" />
                <span>Logout</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <DemoBanner isManagement={isManagement} isSales={isSales} isInventory={isInventory} />
        <main data-tour="page-main" className="flex flex-1 flex-col gap-4 p-4 lg:gap-6 lg:p-6 bg-background print:block print:p-0">
          {children}
        </main>
      </div>
    </div>
    </InventoryGuardianProvider>
    </TourProvider>
  );
}
