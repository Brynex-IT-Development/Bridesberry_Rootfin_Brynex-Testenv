import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import {
    // Rail
    FileText,
    FileChartColumn,
    ShoppingCart,
    Box,
    Truck,
    ChartLine,
    Wallet,
    ReceiptText,
    DollarSign,
    CalendarClock,
    FolderLock,
    Notebook,
    Users,
    // Sub-menus
    List,
    Layers,
    SlidersHorizontal,
    ArrowLeftRight,
    ShoppingBasket,
    ScanBarcode,
    TriangleAlert,
    FolderClosed,
    RotateCcw,
    ClipboardList,
    PackageCheck,
    Undo2,
    Store,
    UserPlus,
    UserCog,
    KeyRound,
    CalendarCheck,
    PackageOpen,
    ShieldCheck,
    TrendingUp,
    ChartColumn,
    Boxes,
    Hourglass,
    Scale,
    ChevronRight,
} from "lucide-react";
import salesInventoryAccessConfig from "../config/salesInventoryAccess.json";

// Icon rail: 80px wide (w-20). index.css shifts page content by the same width (--sidebar-rail-width).
const RAIL_WIDTH = 80;
const FLYOUT_GAP = 10;
// Keeps the sub-menu open while the pointer crosses the gap from the icon into it
const CLOSE_DELAY_MS = 160;
// A tap fires mouseenter (opens) then click: don't let that click close the menu it just opened
const TAP_GRACE_MS = 350;

const Nav = () => {
    const location = useLocation();
    const currentuser = JSON.parse(localStorage.getItem("rootfinuser")); // Convert back to an object

    // Check user roles and access control
    const userRole = (currentuser?.role || "").toLowerCase().trim();
    const userPower = (currentuser?.power || "").toLowerCase().trim();
    const userEmail = currentuser?.email?.toLowerCase().trim() || "";
    const userLocCode = (currentuser?.locCode || "").toString().trim();

    const adminEmails = [
        "officerootments@gmail.com",
        "brynex@gmail.com",
        "operationsrootments@gmail.com",
        "headoffice01@gmail.com"
    ];

    // Main system administrator - ALWAYS full admin access
    const isAdmin =
        userPower === 'admin' ||
        userPower === 'super_admin' ||
        userRole === 'admin' ||
        userRole === 'superadmin' ||
        adminEmails.includes(userEmail);

    // Warehouse staff (central operations)
    const isWarehouse =
        userPower === 'warehouse' ||
        userLocCode === '858' ||
        userLocCode === '103';

    // BridesBerry store user check
    const isBridesBerry =
        userLocCode === '155' ||
        userEmail.includes('bridesberry') ||
        (currentuser?.username || "").toLowerCase().includes('bridesberry');

    // Cluster Admin / Cluster Manager (NEVER if main admin)
    const isClusterAdmin = !isAdmin && (
        userRole === "cluster_manager" ||
        userRole === "cluster_admin" ||
        userRole.includes("cluster")
    );
    const isClusterManager = isClusterAdmin;

    // Store Admin / Store Manager / Store User (NEVER if main admin or warehouse)
    const isStoreAdmin = !isAdmin && !isWarehouse && (
        userRole === "store_manager" ||
        userRole === "store_admin" ||
        userRole === "store_user" ||
        Boolean(currentuser?.storeName) ||
        Boolean(currentuser?.storeId) ||
        (userLocCode && !['858', '103', '759', '101', '102'].includes(userLocCode)) ||
        isBridesBerry
    );

    // Restricted modules: Inventory Adjustments, Purchase Module, Reorder Alerts, Inactive
    // Must be visible to Admin and Warehouse.
    // NEVER visible to Store Admin or Cluster Admin.
    const canAccessAdminRestrictedModules = (isAdmin || isWarehouse) && !isClusterAdmin;

    const isInAllowedList = salesInventoryAccessConfig.allowedEmails
        .map(email => email.toLowerCase())
        .includes(userEmail);
    const hasSalesInventoryAccess = isAdmin || isInAllowedList || isBridesBerry;

    const activePath = location.pathname;

    const [isOpen, setIsOpen] = useState(true);

    useEffect(() => {
        if (isOpen) {
            document.body.classList.add("sidebar-open");
            document.body.classList.remove("sidebar-closed");
        } else {
            document.body.classList.add("sidebar-closed");
            document.body.classList.remove("sidebar-open");
        }
        window.dispatchEvent(new CustomEvent("sidebar-changed", { detail: { isOpen } }));
    }, [isOpen]);

    // Some pages (Income, Expenses, Record Expense) have their own button that toggles the sidebar
    useEffect(() => {
        const handleToggle = () => setIsOpen((prev) => !prev);
        window.addEventListener("toggle-sidebar", handleToggle);
        return () => window.removeEventListener("toggle-sidebar", handleToggle);
    }, []);

    // ── Menu ──
    const inventoryLinks = [
        { to: "/shoe-sales/items", label: "Items", Icon: List },
        { to: "/shoe-sales/item-groups", label: "Item Groups", Icon: Layers },
        // Inventory Adjustments: NEVER visible to Store Admin or Cluster Admin
        ...(canAccessAdminRestrictedModules ? [
            { to: "/inventory/adjustments", label: "Inventory Adjustments", Icon: SlidersHorizontal },
        ] : []),
        { to: "/inventory/transfer-orders", label: "Transfer Orders", Icon: ArrowLeftRight },
        { to: "/inventory/store-orders", label: "Store Orders", Icon: ShoppingBasket },
        { to: "/inventory/barcode-printing", label: "Barcode Printing", Icon: ScanBarcode },
        // Reorder Alerts and Inactive: NEVER visible to Store Admin or Cluster Admin
        ...(canAccessAdminRestrictedModules ? [
            { to: "/inventory/reorder-alerts", label: "Reorder Alerts", Icon: TriangleAlert },
            { to: "/shoe-sales/inactive", label: "Inactive", Icon: FolderClosed }
        ] : [])
    ];
    const salesLinks = [
        { to: "/sales/invoices", label: "Invoices", Icon: FileText },
        { to: "/sales/returns", label: "Invoice Return", Icon: RotateCcw }
    ];
    const purchaseLinks = [
        { to: "/purchase/orders", label: "Purchase Orders", Icon: ClipboardList },
        { to: "/purchase/receives", label: "Purchase Receives", Icon: PackageCheck },
        { to: "/purchase/bills", label: "Bills", Icon: ReceiptText },
        { to: "/purchase/vendor-credits", label: "Purchase Return", Icon: Undo2 },
        { to: "/purchase/vendors", label: "Vendors", Icon: Users },
    ];
    const manageUsersLinks = [
        { to: "/manage-users/add-store", label: "Add New Store", Icon: Store },
        { to: "/manage-users/add-user", label: "Add New User", Icon: UserPlus },
        { to: "/manage-users/existing-users", label: "Existing Users", Icon: UserCog },
        { to: "/manage-users/reset-password", label: "Reset Password", Icon: KeyRound },
    ];
    const salesInventoryReportLinks = [
        { to: "/reports/sales-by-invoice", label: "Sales by Invoice", Icon: FileText },
        { to: "/reports/sales", label: "Sales Report", Icon: ChartColumn },
        { to: "/reports/sales-by-group", label: "Sales by Group", Icon: Layers },
        { to: "/reports/inventory", label: "Inventory Report", Icon: Boxes },
        { to: "/reports/aging", label: "Aging Report", Icon: Hourglass },
    ];
    const reportLinks = [
        { to: "/BookingReport", label: "Booking Report", Icon: CalendarCheck },
        { to: "/RentOutReport", label: "Rent Out Report", Icon: PackageOpen },
        { to: "/securityReport", label: "Security Report", Icon: ShieldCheck },
        { to: "/Revenuereport", label: "Revenue Report", Icon: TrendingUp },
        // Cluster managers always see the sales & inventory reports
        ...(hasSalesInventoryAccess || isClusterManager ? salesInventoryReportLinks : []),
        { to: "/reports/income-expense", label: "Income & Expense", Icon: Scale },
    ];

    // Each entry is a single link ({ to }) or a group that opens a sub-menu ({ links }).
    // Groups also light up on their sub-pages (e.g. /sales/invoices/new) via `prefixes`.
    const reportsGroup = { key: "reports", label: "Reports", Icon: ChartLine, links: reportLinks, prefixes: ["/reports/"] };
    const financialSummary = { key: "financial-summary", label: "Financial Summary", Icon: FileChartColumn, to: "/datewisedaybook" };

    const railItems = isClusterManager
        // ── CLUSTER MANAGER: only Financial Summary + Reports ──
        ? [financialSummary, reportsGroup]
        : [
            { key: "day-book", label: "Day Book", Icon: FileText, to: "/" },
            financialSummary,
            ...(hasSalesInventoryAccess ? [
                { key: "sales", label: "Sales", Icon: ShoppingCart, links: salesLinks, prefixes: ["/sales"] },
                {
                    key: "inventory", label: "Inventory", Icon: Box, links: inventoryLinks,
                    prefixes: ["/inventory", "/shoe-sales/items", "/shoe-sales/item-groups", "/shoe-sales/inactive"],
                },
            ] : []),
            // Purchase - NEVER visible to Store Admin or Cluster Admin
            ...(canAccessAdminRestrictedModules ? [
                { key: "purchase", label: "Purchase", Icon: Truck, links: purchaseLinks, prefixes: ["/purchase"] },
            ] : []),
            reportsGroup,
            { key: "income", label: "Income", Icon: Wallet, to: "/income" },
            ...(!isStoreAdmin ? [{
                key: "record-expense", label: "Record Expense", Icon: ReceiptText, to: "/record-expense",
                matches: ["/record-expense", "/record-expenses", "/record-expense/new", "/direct-expenses", "/indirect-expenses"],
            }] : []),
            { key: "expenses", label: "Expenses", Icon: DollarSign, to: "/expenses" },
            ...((isAdmin || userRole === "financial_head") ? [
                { key: "late-closures", label: "Late Closures", Icon: CalendarClock, to: "/pending-closures" },
            ] : []),
            // Admin only
            ...((currentuser?.power === 'admin' || currentuser?.locCode === '102') ? [
                ...(currentuser?.power === 'admin' ? [{ key: "close-report", label: "Close Report", Icon: FolderLock, to: "/CloseReport" }] : []),
                { key: "admin-close", label: "Admin Close", Icon: Notebook, to: "/AdminClose" },
                // Manage Users — admin only
                ...(currentuser?.power === 'admin' ? [
                    { key: "manage-users", label: "Manage Users", Icon: Users, links: manageUsersLinks, prefixes: ["/manage-users"] },
                ] : []),
            ] : []),
        ];

    const isItemActive = (item) =>
        item.links
            ? item.links.some((link) => link.to === activePath) || item.prefixes.some((p) => activePath.startsWith(p))
            : (item.matches || [item.to]).includes(activePath);

    // ── Sub-menus (groups) and labels (single icons, profile) ──
    // Both render in a portal so the rail's scrolling list can't clip them.
    // The sub-menu stays mounted after closing (open: false) so it can animate out.
    const [menu, setMenu] = useState(null); // { key, top, open, follow, openId }
    const [tip, setTip] = useState(null); // { key, top }
    const closeTimer = useRef(null);
    const openedAt = useRef(0);
    const menuRef = useRef(null);
    const railRef = useRef(null);
    const triggerRefs = useRef({});

    const cancelClose = () => clearTimeout(closeTimer.current);
    const closeMenu = () => {
        cancelClose();
        setMenu((prev) => (prev?.open ? { ...prev, open: false } : prev));
    };
    const scheduleClose = () => {
        cancelClose();
        closeTimer.current = setTimeout(closeMenu, CLOSE_DELAY_MS);
    };

    const openMenu = (item, element) => {
        cancelClose();
        setTip(null);
        const rect = element.getBoundingClientRect();
        // Line the header up with the icon, but keep the whole menu on screen (header ≈ 64px, rows ≈ 38px)
        const estimatedHeight = 64 + item.links.length * 38;
        const top = Math.max(12, Math.min(rect.top - 6, window.innerHeight - estimatedHeight - 12));
        setMenu((prev) => {
            if (prev?.open && prev.key === item.key) return prev;
            if (!prev?.open) openedAt.current = Date.now();
            return {
                key: item.key,
                top,
                open: true,
                // Already open on another group: glide to the new spot instead of fading out and in
                follow: Boolean(prev?.open),
                // New id each time it opens or switches group, so the rows replay their entrance
                openId: (prev?.openId || 0) + 1,
            };
        });
    };

    const showTip = (key, element) => {
        closeMenu();
        const rect = element.getBoundingClientRect();
        setTip({ key, top: rect.top + rect.height / 2 });
    };
    const hideTip = () => setTip(null);

    const focusMenuLink = (which) => {
        // After React has applied open (and dropped `inert`)
        requestAnimationFrame(() => {
            const links = menuRef.current?.querySelectorAll("a");
            if (links?.length) links[which === "last" ? links.length - 1 : 0].focus();
        });
    };

    useEffect(() => {
        closeMenu();
        setTip(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activePath]);

    useEffect(() => () => clearTimeout(closeTimer.current), []);

    // Escape closes and returns focus to the icon; a press outside the rail and menu closes too
    const menuOpen = Boolean(menu?.open);
    const openKey = menu?.key;
    useEffect(() => {
        if (!menuOpen) return undefined;
        const handleKey = (e) => {
            if (e.key !== "Escape") return;
            triggerRefs.current[openKey]?.focus();
            closeMenu();
        };
        const handlePointerDown = (e) => {
            if (menuRef.current?.contains(e.target) || railRef.current?.contains(e.target)) return;
            closeMenu();
        };
        window.addEventListener("keydown", handleKey);
        document.addEventListener("pointerdown", handlePointerDown);
        return () => {
            window.removeEventListener("keydown", handleKey);
            document.removeEventListener("pointerdown", handlePointerDown);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [menuOpen, openKey]);

    const handleGroupClick = (item, event) => {
        const isOpenHere = menu?.open && menu.key === item.key;
        if (isOpenHere && Date.now() - openedAt.current > TAP_GRACE_MS) {
            closeMenu();
            return;
        }
        openMenu(item, event.currentTarget);
        // Opened from the keyboard: move focus into the sub-menu
        if (event.detail === 0) focusMenuLink("first");
    };

    const handleGroupKeyDown = (item, event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
            event.preventDefault();
            openMenu(item, event.currentTarget);
            focusMenuLink("first");
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            openMenu(item, event.currentTarget);
            focusMenuLink("last");
        }
    };

    // Up/Down/Home/End move between the sub-menu's links; Left goes back to the icon
    const handleMenuKeyDown = (event) => {
        const links = [...(menuRef.current?.querySelectorAll("a") || [])];
        const index = links.indexOf(document.activeElement);
        let next = null;
        if (event.key === "ArrowDown") next = links[(index + 1) % links.length];
        else if (event.key === "ArrowUp") next = links[(index - 1 + links.length) % links.length];
        else if (event.key === "Home") next = links[0];
        else if (event.key === "End") next = links[links.length - 1];
        else if (event.key === "ArrowLeft") {
            event.preventDefault();
            triggerRefs.current[menu?.key]?.focus();
            closeMenu();
            return;
        }
        if (next) {
            event.preventDefault();
            next.focus();
        }
    };

    const handleMenuBlur = (event) => {
        const to = event.relatedTarget;
        if (menuRef.current?.contains(to) || to === triggerRefs.current[menu?.key]) return;
        scheduleClose();
    };

    const iconButtonClasses = (active, expanded = false) =>
        `relative flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[16px] outline-none transition-[background-color,color,box-shadow,scale] duration-200 ease-out active:scale-[0.94] focus-visible:ring-2 focus-visible:ring-[#c084fc]/70 motion-reduce:transition-none ${
            active
                ? "bg-[#a855f7] text-white shadow-[0_6px_22px_rgba(168,85,247,0.45)]"
                : expanded
                    ? "bg-white/[0.09] text-white"
                    : "text-zinc-100 hover:bg-white/[0.07] hover:text-white"
        }`;

    const userInitial = (currentuser?.name || currentuser?.power || "A").charAt(0).toUpperCase();
    const menuItem = menu && railItems.find((item) => item.key === menu.key && item.links);
    const tipItem = tip && (tip.key === "profile" ? { key: "profile" } : railItems.find((item) => item.key === tip.key));
    const flyoutLeft = RAIL_WIDTH + FLYOUT_GAP;

    const renderMenu = () => {
        if (!menuItem) return null;
        const { Icon: GroupIcon } = menuItem;
        const open = menu.open;

        return (
            <div
                ref={menuRef}
                id={`rail-menu-${menuItem.key}`}
                aria-label={menuItem.label}
                inert={!open}
                style={{ left: flyoutLeft, top: menu.top }}
                onMouseEnter={cancelClose}
                onMouseLeave={scheduleClose}
                onBlur={handleMenuBlur}
                onKeyDown={handleMenuKeyDown}
                className={`fixed z-[100000] w-[248px] origin-top-left rounded-[18px] border border-white/[0.07] bg-[#141518]/95 p-1.5 backdrop-blur-xl shadow-[0_24px_60px_-12px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.05)] motion-reduce:transition-none ${
                    menu.follow ? "transition-[opacity,translate,scale,top]" : "transition-[opacity,translate,scale]"
                } ${
                    open
                        ? "translate-x-0 scale-100 opacity-100 duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
                        : "pointer-events-none -translate-x-2 scale-[0.97] opacity-0 duration-150 ease-in"
                }`}
            >
                {/* Header */}
                <div className="flex items-center gap-2.5 px-2.5 pt-2 pb-2.5">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#a855f7]/15 text-[#c084fc]">
                        <GroupIcon size={15} strokeWidth={2} />
                    </span>
                    <span className="text-[13px] font-semibold tracking-tight text-white">{menuItem.label}</span>
                    <span className="ml-auto text-[11px] tabular-nums text-zinc-500">{menuItem.links.length}</span>
                </div>
                <div className="mx-2 mb-1 h-px bg-gradient-to-r from-white/[0.08] via-white/[0.06] to-transparent" />

                {/* Links */}
                {menuItem.links.map((link, index) => {
                    const active = activePath === link.to;
                    const { Icon } = link;
                    return (
                        <Link
                            key={`${menu.openId}:${link.to}`}
                            to={link.to}
                            aria-current={active ? "page" : undefined}
                            style={{ animationDelay: `${Math.min(index, 8) * 18}ms` }}
                            className={`group/row flex h-9 items-center gap-3 rounded-[10px] px-2.5 text-[13px] outline-none transition-colors duration-150 motion-safe:animate-[rail-row-in_280ms_cubic-bezier(0.16,1,0.3,1)_both] ${
                                active
                                    ? "bg-[#a855f7]/[0.14] font-medium text-white"
                                    : "text-zinc-300 hover:bg-white/[0.05] hover:text-white focus-visible:bg-white/[0.06] focus-visible:text-white"
                            }`}
                        >
                            <Icon
                                size={16}
                                strokeWidth={1.75}
                                className={`shrink-0 transition-colors duration-150 ${
                                    active ? "text-[#c084fc]" : "text-zinc-500 group-hover/row:text-zinc-200 group-focus-visible/row:text-zinc-200"
                                }`}
                            />
                            <span className="flex-1 truncate">{link.label}</span>
                            {active ? (
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#c084fc] shadow-[0_0_8px_rgba(192,132,252,0.8)]" />
                            ) : (
                                <ChevronRight
                                    size={14}
                                    className="shrink-0 -translate-x-1 text-zinc-500 opacity-0 transition-[opacity,translate] duration-150 group-hover/row:translate-x-0 group-hover/row:opacity-100 group-focus-visible/row:translate-x-0 group-focus-visible/row:opacity-100"
                                />
                            )}
                        </Link>
                    );
                })}
            </div>
        );
    };

    const renderTip = () => {
        if (!tipItem) return null;
        const isProfile = tipItem.key === "profile";
        return (
            <div
                role="tooltip"
                style={{ left: flyoutLeft, top: tip.top }}
                className="pointer-events-none fixed z-[100000] -translate-y-1/2 rounded-xl border border-white/[0.07] bg-[#141518]/95 px-3 py-2 backdrop-blur-xl shadow-[0_12px_32px_rgba(0,0,0,0.45)] motion-safe:animate-[rail-tip-in_160ms_cubic-bezier(0.16,1,0.3,1)_both]"
            >
                {isProfile ? (
                    <>
                        <div className="text-[13px] font-semibold text-white whitespace-nowrap">{currentuser?.name || "Admin Name"}</div>
                        <div className="text-[11px] text-zinc-400 whitespace-nowrap">{currentuser?.email || "admin@gmail.com"}</div>
                    </>
                ) : (
                    <span className="text-[12px] font-medium text-white whitespace-nowrap">{tipItem.label}</span>
                )}
            </div>
        );
    };

    const tipHandlers = (key) => ({
        onMouseEnter: (e) => showTip(key, e.currentTarget),
        onMouseLeave: hideTip,
        onFocus: (e) => showTip(key, e.currentTarget),
        onBlur: hideTip,
    });

    return (
        <div className={`flex ${location.pathname === "/login" ? "hidden" : "block"}`}>
            {/* Floating button to open sidebar when closed */}
            {!isOpen && (
                <button
                    onClick={() => setIsOpen(true)}
                    title="Open Sidebar Menu"
                    className="fixed top-3 left-3 z-[99999] p-2 rounded-xl bg-white text-[#1e293b] border border-gray-200 hover:bg-gray-50 hover:border-gray-300 transition-all shadow-md flex items-center justify-center cursor-pointer active:scale-95 no-print"
                >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5 text-[#1e293b]">
                        <line x1="5" y1="4" x2="5" y2="20"/>
                        <line x1="10" y1="4" x2="10" y2="20"/>
                        <path d="M15 8l4 4-4 4"/>
                    </svg>
                </button>
            )}

            {/* Icon rail */}
            <aside
                ref={railRef}
                aria-label="Main navigation"
                className={`fixed top-0 left-0 z-[99999] flex h-full w-20 flex-col items-center bg-[#0e0f11] text-white transition-transform duration-300 ${
                    isOpen ? "translate-x-0" : "-translate-x-full"
                }`}
            >
                {/* Logo */}
                <div className="shrink-0 pt-5 pb-6">
                    <Link
                        to="/"
                        aria-label="RootFin home"
                        className="flex h-11 w-11 items-center justify-center rounded-full bg-[#a855f7] text-[19px] font-extrabold text-white shadow-[0_0_26px_rgba(168,85,247,0.5)] outline-none transition-[scale] duration-200 active:scale-95 focus-visible:ring-2 focus-visible:ring-white/60"
                    >
                        R
                    </Link>
                </div>

                <nav className="flex w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto pb-4 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                    {railItems.map((item) => {
                        const active = isItemActive(item);
                        const { Icon } = item;

                        if (item.links) {
                            const expanded = Boolean(menu?.open && menu.key === item.key);
                            return (
                                <button
                                    key={item.key}
                                    type="button"
                                    ref={(el) => { triggerRefs.current[item.key] = el; }}
                                    aria-label={item.label}
                                    aria-haspopup="true"
                                    aria-expanded={expanded}
                                    aria-controls={expanded ? `rail-menu-${item.key}` : undefined}
                                    onClick={(e) => handleGroupClick(item, e)}
                                    onKeyDown={(e) => handleGroupKeyDown(item, e)}
                                    onMouseEnter={(e) => openMenu(item, e.currentTarget)}
                                    onMouseLeave={scheduleClose}
                                    className={`${iconButtonClasses(active, expanded)} cursor-pointer`}
                                >
                                    <Icon size={20} strokeWidth={1.75} />
                                </button>
                            );
                        }

                        return (
                            <Link
                                key={item.key}
                                to={item.to}
                                aria-label={item.label}
                                aria-current={active ? "page" : undefined}
                                {...tipHandlers(item.key)}
                                className={iconButtonClasses(active)}
                            >
                                <Icon size={20} strokeWidth={1.75} />
                            </Link>
                        );
                    })}
                </nav>

                {/* User */}
                <div className="shrink-0 pt-2 pb-4">
                    <div
                        tabIndex={0}
                        aria-label={`${currentuser?.name || "Admin Name"}, ${currentuser?.email || "admin@gmail.com"}`}
                        {...tipHandlers("profile")}
                        className="flex h-14 w-14 items-center justify-center rounded-full bg-[#1c1d21] outline-none transition-colors duration-200 hover:bg-[#232429] focus-visible:ring-2 focus-visible:ring-[#c084fc]/70"
                    >
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#a855f7] text-sm font-bold text-white">
                            {userInitial}
                        </div>
                    </div>
                </div>
            </aside>

            {typeof document !== "undefined" && createPortal(<>{renderMenu()}{renderTip()}</>, document.body)}
        </div>
    )
}

export default Nav
