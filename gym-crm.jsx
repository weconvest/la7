import React, { useState, useMemo, useReducer, useEffect, createContext, useContext, useRef, useCallback } from "react";
import {
  Users, UserPlus, LogOut, Calendar, DollarSign, Activity, Shield,
  AlertTriangle, Search, Plus, X, Trash2, Edit2, Check, Upload,
  TrendingUp, Clock, ChevronRight, Dumbbell, Apple, Briefcase,
  Image as ImageIcon, ArrowLeft, Filter, Settings, Eye, FileSpreadsheet,
  CreditCard, Banknote, FileText, Phone, User as UserIcon, KeyRound,
  Printer, Download, Receipt, ClipboardList, Menu, ChevronDown,
  Lock, ZoomIn, Tag, ShieldCheck
} from "lucide-react";

// ============================================================================
// HELPERS
// ============================================================================
const uid = () => Math.random().toString(36).slice(2, 10);

const fmtDateTime = (iso) => {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const fmtDate = (iso) => {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
};
const todayISO = () => new Date().toISOString();
const daysBetween = (a, b) => Math.ceil((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
const hoursBetween = (a, b) => (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
const isSameDay = (a, b) => { const da=new Date(a), db=new Date(b); return da.getFullYear()===db.getFullYear() && da.getMonth()===db.getMonth() && da.getDate()===db.getDate(); };
const isSameMonth = (a, b) => { const da=new Date(a), db=new Date(b); return da.getFullYear()===db.getFullYear() && da.getMonth()===db.getMonth(); };
const isSameYear = (a, b) => new Date(a).getFullYear() === new Date(b).getFullYear();

const subStatus = (sub) => {
  const today = new Date(); today.setHours(0,0,0,0);
  const end = new Date(sub.endDate); end.setHours(23,59,59,999);
  return sub.sessionsRemaining > 0 && end >= today ? "active" : "expired";
};
const isExpiringSoon = (sub) => {
  if (subStatus(sub) !== "active") return false;
  return sub.sessionsRemaining <= 3 || daysBetween(new Date(), sub.endDate) <= 7;
};
const fmtMoney = (n) => `EGP ${Number(n||0).toLocaleString()}`;

// Invoice numbering: INV-YYYYMM-{4digit seq}
const invoiceNumber = (payment, allPayments) => {
  const d = new Date(payment.datetime);
  const yymm = `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}`;
  const sameMonth = allPayments
    .filter(p => isSameMonth(p.datetime, payment.datetime))
    .sort((a,b) => new Date(a.datetime) - new Date(b.datetime));
  const idx = sameMonth.findIndex(p => p.id === payment.id);
  return `INV-${yymm}-${String(idx + 1).padStart(4, "0")}`;
};

// Payment method label (handles split payments)
const paymentMethodLabel = (p) => {
  if (p.splits && p.splits.length > 1) return "Split";
  return p.method || (p.splits?.[0]?.method) || "—";
};
const paymentTotal = (p) => {
  if (p.splits && p.splits.length) return p.splits.reduce((s, x) => s + Number(x.amount||0), 0);
  return Number(p.amount || 0);
};

// Debounce hook for search
const useDebounce = (value, delay = 250) => {
  const [d, setD] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setD(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return d;
};

// CSV export
const downloadCSV = (filename, rows) => {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const escape = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(","), ...rows.map(r => headers.map(h => escape(r[h])).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
};

// Cooldown — coaches can deduct once every 12 hours per subscription
const COACH_COOLDOWN_HOURS = 12;

// ============================================================================
// PERMISSIONS — single source of truth for both UI and dispatch validation
// ============================================================================
// PT sessions can ONLY be deducted by coach or coaches_manager.
// Founder retains override (data integrity / corrections).
// Front Desk and everyone else are explicitly blocked.
const canDeductPT = (role) => role === "coach" || role === "coaches_manager" || role === "founder";

// Class sessions — Front Desk can check-in (per existing flow); also coach/coaches_manager/founder.
const canDeductClass = (role) => role === "front_desk" || role === "coach" || role === "coaches_manager" || role === "founder";

// Generic deduct check — depends on subscription type
const canDeductSubscription = (role, subType) => subType === "PT" ? canDeductPT(role) : canDeductClass(role);

// Only Founder can edit package prices
const canEditPackages = (role) => role === "founder";

// Centralized authorization error class — same shape backend would return
class AuthorizationError extends Error {
  constructor(action) {
    super(`UNAUTHORIZED: role not permitted for action "${action}"`);
    this.code = 403;
    this.name = "AuthorizationError";
  }
}

// ============================================================================
// SEED DATA
// ============================================================================
const seedCoaches = [
  { id: "c1", name: "Khaled Mansour", specialization: "Strength & Conditioning", phone: "010-1111-1001", email: "khaled@la7.gym" },
  { id: "c2", name: "Yara Ibrahim", specialization: "HIIT & Cardio", phone: "010-1111-1002", email: "yara@la7.gym" },
  { id: "c3", name: "Omar Selim", specialization: "Powerlifting", phone: "010-1111-1003", email: "omar@la7.gym" },
];

const seedStaff = [
  { id: "f1",  name: "Sara Founder",     role: "founder",          phone: "010-9999-0001", email: "sara@la7.gym",   paymentPin: "0000" },
  { id: "gm1", name: "Tarek Hassan",     role: "general_manager",  phone: "010-9999-0002", email: "tarek@la7.gym",  paymentPin: "0000" },
  { id: "cm1", name: "Nour El-Din",      role: "coaches_manager",  phone: "010-9999-0003", email: "nour@la7.gym",   paymentPin: "0000" },
  { id: "clm1",name: "Heba Mostafa",     role: "classes_manager",  phone: "010-9999-0006", email: "heba@la7.gym",   paymentPin: "0000" },
  { id: "ac1", name: "Maged Refaat",     role: "accountant",       phone: "010-9999-0007", email: "maged@la7.gym",  paymentPin: "0000" },
  { id: "s1",  name: "Mariam Adel",      role: "front_desk",       phone: "010-9999-0004", email: "mariam@la7.gym", paymentPin: "0000" },
  { id: "s2",  name: "Hossam Fathy",     role: "front_desk",       phone: "010-9999-0005", email: "hossam@la7.gym", paymentPin: "0000" },
];

const memberNames = [
  "Ahmed Hassan","Layla Rashid","Mostafa Salah","Nadia Farouk","Karim Anwar",
  "Salma Gamal","Youssef Magdy","Hana Khalil","Tamer Said","Reem Aboud",
  "Ziad Nassar","Mona Sherif","Fares Helmy","Dina Naguib","Bassem Wagdi",
  "Amira Halim","Sherif Tawfik","Iman Ezzat",
];

const PACKAGES = {
  PT: [
    { name: "PT Starter (8 sessions)",  sessions: 8,  days: 30, price: 3200 },
    { name: "PT Standard (12 sessions)",sessions: 12, days: 45, price: 4500 },
    { name: "PT Premium (24 sessions)", sessions: 24, days: 90, price: 8400 },
  ],
  Class: [
    { name: "Class Drop-in (4 sessions)",   sessions: 4,  days: 21, price: 800 },
    { name: "Class Monthly (12 sessions)",  sessions: 12, days: 30, price: 1800 },
    { name: "Class Quarterly (36 sessions)",sessions: 36, days: 90, price: 4800 },
  ],
  Nutrition: [
    { name: "Nutrition Plan (4 consults)", sessions: 4, days: 30, price: 1500 },
    { name: "Nutrition Plan (8 consults)", sessions: 8, days: 60, price: 2700 },
  ],
};

const RECEIPT_PLACEHOLDER = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMDAiIGhlaWdodD0iMjAwIj48cmVjdCBmaWxsPSIjMmEyYTJhIiB3aWR0aD0iMzAwIiBoZWlnaHQ9IjIwMCIvPjx0ZXh0IHg9IjUwJSIgeT0iNDUlIiBmaWxsPSIjRjVGNUY1IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBkeT0iLjNlbSIgZm9udC1mYW1pbHk9Im1vbm9zcGFjZSIgZm9udC1zaXplPSIxNiIgZm9udC13ZWlnaHQ9ImJvbGQiPkJBTksgVFJBTlNGRVI8L3RleHQ+PHRleHQgeD0iNTAlIiB5PSI2MCUiIGZpbGw9IiM5YTlhOWEiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGR5PSIuM2VtIiBmb250LWZhbWlseT0ibW9ub3NwYWNlIiBmb250LXNpemU9IjEyIj5SRUNFSVBUPC90ZXh0Pjwvc3ZnPg==";

function generateSeed() {
  const members = [], subscriptions = [], payments = [], attendance = [];
  const now = new Date();
  const monthsBack = (n) => { const d = new Date(now); d.setMonth(d.getMonth()-n); return d; };
  const frontDeskIds = ["s1", "s2"];

  memberNames.forEach((name, idx) => {
    const memberId = `m${idx+1}`;
    const phone = `010-${String(2000+idx).padStart(4,"0")}-${String(3000+idx*7).padStart(4,"0")}`;
    members.push({ id: memberId, name, phone });

    const subCount = 1 + Math.floor(Math.random()*2);
    for (let s = 0; s < subCount; s++) {
      const types = ["PT","Class","Nutrition"];
      const type = types[Math.floor(Math.random()*types.length)];
      const pkgList = PACKAGES[type];
      const pkg = pkgList[Math.floor(Math.random()*pkgList.length)];
      const coach = seedCoaches[Math.floor(Math.random()*seedCoaches.length)];

      const monthsAgo = Math.floor(Math.random()*3);
      const start = monthsBack(monthsAgo);
      start.setDate(1 + Math.floor(Math.random()*25));
      const end = new Date(start); end.setDate(end.getDate() + pkg.days);

      const isOldExpired = monthsAgo >= 2 && Math.random() > 0.4;
      const sessionsUsed = isOldExpired ? pkg.sessions : Math.floor(Math.random()*pkg.sessions);
      const sessionsRemaining = Math.max(0, pkg.sessions - sessionsUsed);

      const subId = uid();
      const payId = uid();
      const methods = ["Cash","Visa","Bank Transfer"];
      const method = methods[Math.floor(Math.random()*methods.length)];
      const fdId = frontDeskIds[Math.floor(Math.random()*frontDeskIds.length)];

      const payDate = new Date(start);
      payDate.setHours(10+Math.floor(Math.random()*8), Math.floor(Math.random()*60), Math.floor(Math.random()*60));

      payments.push({
        id: payId, memberId, subscriptionId: subId,
        amount: pkg.price, type, method,
        splits: [{ method, amount: pkg.price }],
        discount: Math.random() < 0.25 ? Math.round(pkg.price * 0.1 / 100) * 100 : 0,
        bankTransferImage: method === "Bank Transfer" ? RECEIPT_PLACEHOLDER : null,
        datetime: payDate.toISOString(),
        recordedBy: fdId,
      });

      subscriptions.push({
        id: subId, memberId, type,
        instructorId: coach.id, packageName: pkg.name,
        totalSessions: pkg.sessions, sessionsRemaining,
        startDate: start.toISOString(), endDate: end.toISOString(),
        paymentId: payId,
        lastDeductionByCoach: {}, // map coachId -> ISO timestamp
      });

      for (let a = 0; a < sessionsUsed; a++) {
        const attDate = new Date(start);
        attDate.setDate(attDate.getDate() + Math.floor(Math.random() * Math.max(1, daysBetween(start, end))));
        attDate.setHours(8+Math.floor(Math.random()*12), Math.floor(Math.random()*60), Math.floor(Math.random()*60));
        attendance.push({
          id: uid(), memberId, subscriptionId: subId,
          datetime: attDate.toISOString(),
          deductedBy: type === "Class" ? fdId : coach.id,
        });
      }
    }
  });
  return { members, subscriptions, payments, attendance };
}

const SEED = generateSeed();

// ============================================================================
// REDUCER / CONTEXT
// ============================================================================
const initialState = {
  coaches: seedCoaches, staff: seedStaff,
  members: SEED.members, subscriptions: SEED.subscriptions,
  payments: SEED.payments, attendance: SEED.attendance,
  packages: [
    ...PACKAGES.PT.map((p, i) => ({ id: `pkg-pt-${i+1}`, type: "PT", ...p })),
    ...PACKAGES.Class.map((p, i) => ({ id: `pkg-cl-${i+1}`, type: "Class", ...p })),
    ...PACKAGES.Nutrition.map((p, i) => ({ id: `pkg-nu-${i+1}`, type: "Nutrition", ...p })),
  ],
};

function reducer(state, action) {
  // ───────── BACKEND-LEVEL PERMISSION ENFORCEMENT ─────────
  // Even if frontend hides a button, dispatch validates role too.
  // Simulates a server-side guard. Throws AuthorizationError on violation.
  if (action.type === "DEDUCT_SESSION") {
    const sub = state.subscriptions.find(s => s.id === action.subscriptionId);
    if (!sub) return state;
    if (!canDeductSubscription(action.actorRole, sub.type)) {
      throw new AuthorizationError(`DEDUCT_${sub.type}_SESSION`);
    }
  }
  if (action.type === "UPDATE_PACKAGE" || action.type === "ADD_PACKAGE" || action.type === "DELETE_PACKAGE") {
    if (!canEditPackages(action.actorRole)) {
      throw new AuthorizationError("EDIT_PACKAGE");
    }
  }
  // Payment confirmation requires verified PIN flag
  if (action.type === "ADD_PAYMENT" && action.payment?.requiresVerification && !action.payment?.verified) {
    throw new AuthorizationError("UNVERIFIED_PAYMENT");
  }

  switch (action.type) {
    case "ADD_MEMBER": return { ...state, members: [...state.members, action.member] };
    case "UPDATE_MEMBER": return { ...state, members: state.members.map(m => m.id===action.member.id ? action.member : m) };
    case "DELETE_MEMBER": return {
      ...state,
      members: state.members.filter(m => m.id !== action.id),
      subscriptions: state.subscriptions.filter(s => s.memberId !== action.id),
      payments: state.payments.filter(p => p.memberId !== action.id),
      attendance: state.attendance.filter(a => a.memberId !== action.id),
    };
    case "ADD_SUBSCRIPTION": return { ...state, subscriptions: [...state.subscriptions, action.subscription] };
    case "UPDATE_SUBSCRIPTION": return { ...state, subscriptions: state.subscriptions.map(s => s.id===action.subscription.id ? action.subscription : s) };
    case "DELETE_SUBSCRIPTION": return { ...state, subscriptions: state.subscriptions.filter(s => s.id !== action.id) };
    case "ADD_PAYMENT": return { ...state, payments: [...state.payments, action.payment] };
    case "UPDATE_PAYMENT": return { ...state, payments: state.payments.map(p => p.id===action.payment.id ? action.payment : p) };
    case "DELETE_PAYMENT": return { ...state, payments: state.payments.filter(p => p.id !== action.id) };
    case "ADD_ATTENDANCE": return { ...state, attendance: [...state.attendance, action.attendance] };
    case "DEDUCT_SESSION": {
      const subs = state.subscriptions.map(s => {
        if (s.id !== action.subscriptionId) return s;
        const next = { ...s, sessionsRemaining: Math.max(0, s.sessionsRemaining - 1) };
        if (action.cooldownKey) {
          next.lastDeductionByCoach = { ...(s.lastDeductionByCoach || {}), [action.cooldownKey]: todayISO() };
        }
        return next;
      });
      const att = {
        id: uid(), memberId: action.memberId, subscriptionId: action.subscriptionId,
        datetime: todayISO(), deductedBy: action.deductedBy,
      };
      return { ...state, subscriptions: subs, attendance: [...state.attendance, att] };
    }
    case "REASSIGN_COACH":
      return { ...state, subscriptions: state.subscriptions.map(s => s.id===action.subscriptionId ? { ...s, instructorId: action.newCoachId } : s) };
    case "ADD_COACH": return { ...state, coaches: [...state.coaches, action.coach] };
    case "UPDATE_COACH": return { ...state, coaches: state.coaches.map(c => c.id===action.coach.id ? action.coach : c) };
    case "DELETE_COACH": return { ...state, coaches: state.coaches.filter(c => c.id !== action.id) };
    case "ADD_STAFF": return { ...state, staff: [...state.staff, action.staff] };
    case "UPDATE_STAFF": return { ...state, staff: state.staff.map(s => s.id===action.staff.id ? action.staff : s) };
    case "DELETE_STAFF": return { ...state, staff: state.staff.filter(s => s.id !== action.id) };
    case "ADD_PACKAGE": return { ...state, packages: [...state.packages, action.pkg] };
    case "UPDATE_PACKAGE": return { ...state, packages: state.packages.map(p => p.id===action.pkg.id ? action.pkg : p) };
    case "DELETE_PACKAGE": return { ...state, packages: state.packages.filter(p => p.id !== action.id) };
    default: return state;
  }
}

const AppCtx = createContext(null);
const useApp = () => useContext(AppCtx);

// ============================================================================
// UI PRIMITIVES
// ============================================================================
const Btn = ({ children, onClick, variant="primary", size="md", className="", disabled, type="button", title }) => {
  const base = "inline-flex items-center justify-center gap-2 font-bold uppercase tracking-wider transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed select-none active:scale-[0.97]";
  const sizes = { sm:"px-3.5 py-2 text-[11px]", md:"px-5 py-3 text-[13px]", lg:"px-7 py-3.5 text-sm" };
  const variants = {
    primary:"bg-[#E5E5E5] text-black hover:bg-white border border-[#E5E5E5] hover:border-white hover:-translate-y-px shadow-[0_1px_0_rgba(255,255,255,0.05)] hover:shadow-[0_4px_16px_rgba(229,229,229,0.15)]",
    ghost:"bg-transparent text-[#F0F0F0] border border-[#3A3A3A] hover:border-[#E5E5E5] hover:text-[#E5E5E5] hover:bg-[#1A1A1A]",
    danger:"bg-transparent text-red-400 border border-red-900/60 hover:bg-red-950/40 hover:border-red-500",
    dark:"bg-[#2A2A2A] text-[#F0F0F0] border border-[#3A3A3A] hover:bg-[#3A3A3A] hover:border-[#5A5A5A]",
  };
  return (
    <button type={type} title={title} onClick={onClick} disabled={disabled} className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}>
      {children}
    </button>
  );
};

const Card = ({ children, className="", interactive=false }) => (
  <div className={`bg-[#141414] border border-[#262626] transition-all duration-300 ${interactive ? "hover:border-[#3A3A3A] hover:bg-[#181818]" : ""} ${className}`}>{children}</div>
);

const Field = ({ label, children, required, hint }) => (
  <div className="flex flex-col gap-2 min-w-0">
    <label className="text-[11px] uppercase tracking-[0.18em] text-[#9A9A9A] font-mono font-medium">
      {label} {required && <span className="text-[#E5E5E5]">*</span>}
    </label>
    {children}
    {hint && <span className="text-[10px] text-[#7A7A7A] font-mono">{hint}</span>}
  </div>
);

const Input = ({ value, onChange, type="text", placeholder, required, className="", ...rest }) => (
  <input
    type={type} value={value} onChange={onChange} placeholder={placeholder} required={required} {...rest}
    className={`bg-[#0A0A0A] border border-[#2A2A2A] focus:border-[#E5E5E5] text-[#F0F0F0] px-3.5 py-3 outline-none transition-all duration-200 font-mono text-sm placeholder:text-[#3A3A3A] w-full hover:border-[#3A3A3A] focus:bg-[#0F0F0F] ${className}`}
  />
);

const Select = ({ value, onChange, children, className="" }) => (
  <select value={value} onChange={onChange}
    className={`bg-[#0A0A0A] border border-[#2A2A2A] focus:border-[#E5E5E5] text-[#F0F0F0] px-3.5 py-3 outline-none transition-all duration-200 font-mono text-sm w-full hover:border-[#3A3A3A] cursor-pointer ${className}`}>
    {children}
  </select>
);

const Modal = ({ open, onClose, children, title, maxWidth="max-w-2xl" }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-start justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in" onClick={onClose}>
      <div className={`bg-[#141414] border border-[#3A3A3A] w-full ${maxWidth} my-4 sm:my-8 animate-scale-in shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 sm:px-7 py-4 sm:py-5 border-b border-[#262626] sticky top-0 bg-[#141414] z-10">
          <h3 className="font-bold uppercase tracking-[0.18em] text-[13px] sm:text-[14px] truncate">{title}</h3>
          <button onClick={onClose} className="text-[#9A9A9A] hover:text-white transition-all duration-150 hover:rotate-90 transform shrink-0 ml-3"><X size={18} /></button>
        </div>
        <div className="p-5 sm:p-7">{children}</div>
      </div>
    </div>
  );
};

const ConfirmModal = ({ open, onClose, onConfirm, title, message, confirmText="Confirm", danger=true }) => (
  <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
    <p className="text-[14px] text-[#C0C0C0] mb-7 leading-relaxed">{message}</p>
    <div className="flex justify-end gap-3 flex-wrap">
      <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
      <Btn variant={danger ? "danger" : "primary"} onClick={() => { onConfirm(); onClose(); }}>{confirmText}</Btn>
    </div>
  </Modal>
);

// CLEAN STAT CARD — no background icons (UI cleanup #5)
const StatCard = ({ label, value, accent, sublabel }) => (
  <div className="bg-[#141414] border border-[#262626] p-5 sm:p-6 hover:border-[#3A3A3A] hover:bg-[#181818] transition-all duration-300">
    <div className="text-[11px] uppercase tracking-[0.22em] text-[#9A9A9A] font-mono font-medium mb-3">{label}</div>
    <div className={`text-[26px] sm:text-[30px] leading-none font-bold font-mono tracking-tight break-all ${accent ? "text-[#F5F5F5]" : "text-[#F0F0F0]"}`}>{value}</div>
    {sublabel && <div className="text-[11px] text-[#7A7A7A] font-mono mt-2">{sublabel}</div>}
  </div>
);

const Tabs = ({ tabs, active, onChange }) => (
  <div className="flex border-b border-[#262626] overflow-x-auto no-scrollbar">
    {tabs.map(t => (
      <button key={t} onClick={() => onChange(t)}
        className={`px-4 sm:px-6 py-3 sm:py-4 text-[11px] sm:text-[12px] uppercase tracking-[0.18em] sm:tracking-[0.22em] font-bold transition-all duration-200 whitespace-nowrap relative ${
          active === t ? "text-[#F5F5F5]" : "text-[#7A7A7A] hover:text-[#E5E5E5]"
        }`}>
        {t}
        {active === t && <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#F5F5F5]" />}
      </button>
    ))}
  </div>
);

const StatusBadge = ({ status }) => {
  const cls = status === "active"
    ? "bg-[#F5F5F5] text-black border border-[#F5F5F5]"
    : "bg-[#3F1515] text-[#FCA5A5] border border-[#7F1D1D]";
  return <span className={`text-[10px] font-bold uppercase tracking-[0.18em] px-2.5 py-1 ${cls}`}>{status}</span>;
};

const WarningBanner = ({ children }) => (
  <div className="flex items-start gap-2 px-3 py-2 bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[#F59E0B] text-[12px] font-mono">
    <AlertTriangle size={14} className="shrink-0 mt-0.5" /><span className="break-words">{children}</span>
  </div>
);

const Toast = ({ msg, onClose }) => {
  if (!msg) return null;
  return (
    <div className="fixed bottom-5 right-5 left-5 sm:left-auto sm:bottom-7 sm:right-7 z-[60] bg-[#141414] border border-[#F5F5F5] px-5 py-3.5 flex items-center gap-3 animate-slide-up shadow-2xl">
      <Check size={16} className="text-[#F5F5F5] shrink-0" />
      <span className="text-[13px] font-mono text-[#F0F0F0] flex-1">{msg}</span>
      <button onClick={onClose} className="text-[#9A9A9A] hover:text-white transition-colors shrink-0"><X size={14} /></button>
    </div>
  );
};

// Search bar primitive — used everywhere
const SearchBar = ({ value, onChange, placeholder="Search..." }) => (
  <div className="relative w-full sm:max-w-md">
    <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7A7A7A] pointer-events-none" />
    <input
      type="text" value={value} onChange={onChange} placeholder={placeholder}
      className="bg-[#0A0A0A] border border-[#2A2A2A] focus:border-[#E5E5E5] text-[#F0F0F0] pl-10 pr-3.5 py-3 outline-none transition-all duration-200 font-mono text-sm placeholder:text-[#3A3A3A] w-full hover:border-[#3A3A3A] focus:bg-[#0F0F0F]"
    />
  </div>
);

// Chip filter group
const ChipGroup = ({ options, value, onChange }) => (
  <div className="flex flex-wrap gap-2">
    {options.map(opt => {
      const v = typeof opt === "string" ? opt : opt.value;
      const lab = typeof opt === "string" ? opt : opt.label;
      const sel = value === v;
      return (
        <button key={v} onClick={() => onChange(v)}
          className={`px-3.5 py-1.5 text-[11px] uppercase tracking-[0.18em] font-bold transition-all duration-200 border ${
            sel ? "bg-[#F5F5F5] text-black border-[#F5F5F5]" : "bg-transparent text-[#9A9A9A] border-[#2A2A2A] hover:border-[#5A5A5A] hover:text-white"
          }`}>{lab}</button>
      );
    })}
  </div>
);

// Section heading
const SectionHeader = ({ title, sublabel, action }) => (
  <div className="flex items-end justify-between flex-wrap gap-3 mb-1">
    <div>
      <h2 className="text-[22px] sm:text-[28px] leading-none font-black uppercase tracking-[0.04em]">{title}</h2>
      {sublabel && <p className="text-[11px] sm:text-[12px] text-[#9A9A9A] font-mono uppercase tracking-[0.22em] mt-2">{sublabel}</p>}
    </div>
    {action}
  </div>
);

// Empty state
const Empty = ({ children }) => (
  <Card className="p-10 text-center text-[#9A9A9A] text-[13px] font-mono">{children}</Card>
);

// LA7 Logo — refined
const LA7Logo = ({ size=28, className="" }) => (
  <svg viewBox="0 0 120 60" width={size*2} height={size} className={className} xmlns="http://www.w3.org/2000/svg">
    <path d="M 8 8 L 8 50 L 30 50 L 30 44 L 14 44 L 14 8 Z" fill="currentColor" />
    <path d="M 14 8 L 18 12 L 18 44 L 14 44 Z" fill="currentColor" opacity="0.4" />
    <path d="M 38 50 L 48 8 L 56 8 L 66 50 L 60 50 L 58 42 L 46 42 L 44 50 Z M 47.5 36 L 56.5 36 L 52 16 Z" fill="currentColor" />
    <path d="M 74 8 L 102 8 L 102 14 L 88 50 L 80 50 L 94 14 L 74 14 Z" fill="currentColor" />
    <path d="M 88 50 L 80 50 L 84 38 L 90 38 Z" fill="currentColor" opacity="0.4" />
    <text x="106" y="14" fontSize="6" fill="currentColor" fontFamily="monospace" opacity="0.7">TM</text>
  </svg>
);

// IMAGE LIGHTBOX — click to expand (used for bank transfer receipts)
const ImageLightbox = ({ src, onClose, caption }) => {
  if (!src) return null;
  return (
    <div className="fixed inset-0 z-[60] bg-black/95 backdrop-blur-md flex flex-col items-center justify-center p-4 sm:p-8 animate-fade-in" onClick={onClose}>
      <button
        onClick={onClose}
        className="absolute top-4 right-4 text-[#9A9A9A] hover:text-white p-2 transition-all hover:rotate-90 transform z-10 bg-[#141414]/70 border border-[#3A3A3A]"
        aria-label="Close"
      >
        <X size={20} />
      </button>
      {caption && (
        <div className="text-[10px] uppercase tracking-[0.3em] text-[#9A9A9A] font-mono mb-4">{caption}</div>
      )}
      <img
        src={src}
        alt={caption || "Receipt"}
        className="max-w-full max-h-[85vh] object-contain border border-[#3A3A3A] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      />
      <div className="text-[10px] text-[#5A5A5A] font-mono uppercase tracking-[0.25em] mt-4">Click anywhere to close</div>
    </div>
  );
};

// BANK TRANSFER PREVIEW — thumbnail with expand button
const BankTransferPreview = ({ src, onExpand }) => {
  if (!src) {
    return (
      <div className="bg-[#0A0A0A] border border-dashed border-[#2A2A2A] p-4 text-center text-[11px] text-[#5A5A5A] font-mono uppercase tracking-[0.2em]">
        No receipt attached
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onExpand}
      className="group relative bg-[#0A0A0A] border border-[#2A2A2A] hover:border-[#F5F5F5] transition-all duration-200 overflow-hidden block w-full"
    >
      <img src={src} alt="Bank transfer receipt" className="w-full h-32 sm:h-40 object-cover" />
      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-all duration-200 flex items-center justify-center">
        <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-2 bg-[#141414] border border-[#F5F5F5] px-3 py-1.5">
          <ZoomIn size={14} className="text-[#F5F5F5]" />
          <span className="text-[11px] uppercase tracking-[0.2em] font-bold">Expand</span>
        </div>
      </div>
      <div className="absolute top-2 left-2 bg-[#141414]/90 px-2 py-1 text-[9px] uppercase tracking-[0.2em] font-bold text-[#F5F5F5] flex items-center gap-1.5 border border-[#3A3A3A]">
        <Receipt size={10} />Bank Transfer
      </div>
    </button>
  );
};

// ============================================================================
// LOGIN
// ============================================================================
function LoginScreen({ onLogin }) {
  const { state } = useApp();
  const roles = [
    { role:"founder",          label:"Founder",          desc:"God mode — full control",            icon:Shield,         user: state.staff.find(s=>s.role==="founder") },
    { role:"general_manager",  label:"General Manager",  desc:"Revenue overview only",              icon:TrendingUp,     user: state.staff.find(s=>s.role==="general_manager") },
    { role:"coaches_manager",  label:"Coaches Manager",  desc:"Coach dashboard + revenue",          icon:Briefcase,      user: state.staff.find(s=>s.role==="coaches_manager") },
    { role:"classes_manager",  label:"Classes Manager",  desc:"Class income + per instructor",      icon:Users,          user: state.staff.find(s=>s.role==="classes_manager") },
    { role:"accountant",       label:"Accountant",       desc:"Payments, invoices, exports",        icon:ClipboardList,  user: state.staff.find(s=>s.role==="accountant") },
    { role:"coach",            label:"Coach",            desc:"My members + my income",             icon:Dumbbell,       user: state.coaches[0] },
    { role:"front_desk",       label:"Front Desk",       desc:"Subscriptions, check-in, revenue",   icon:UserIcon,       user: state.staff.find(s=>s.role==="front_desk") },
  ];

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F0F0F0] flex flex-col">
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-6xl">
          <div className="text-center mb-10 sm:mb-14 animate-fade-in">
            <div className="inline-flex items-center justify-center mb-5">
              <LA7Logo size={48} className="text-[#F5F5F5] sm:hidden" />
              <LA7Logo size={56} className="text-[#F5F5F5] hidden sm:block" />
            </div>
            <p className="text-[#9A9A9A] uppercase text-[10px] sm:text-[11px] tracking-[0.4em] sm:tracking-[0.5em] font-mono">Premium Fitness · Management System</p>
            <div className="w-16 h-px bg-[#3A3A3A] mx-auto mt-5" />
          </div>

          <div className="border border-[#262626] bg-[#141414]">
            <div className="px-5 sm:px-6 py-4 border-b border-[#262626] flex items-center gap-2">
              <KeyRound size={14} className="text-[#E5E5E5]" />
              <span className="text-[11px] sm:text-[12px] uppercase tracking-[0.25em] sm:tracking-[0.3em] font-bold">Demo Role Selector</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              {roles.map((r, i) => (
                <button key={r.role} onClick={() => onLogin(r.role, r.user)}
                  className="group p-5 sm:p-6 text-left transition-all duration-300 hover:bg-[#1F1F1F] border-b last:border-b-0 sm:border-r sm:[&:nth-child(2n)]:border-r-0 lg:[&:nth-child(2n)]:border-r lg:[&:nth-child(4n)]:border-r-0 xl:[&:nth-child(4n)]:border-r xl:last:border-r-0 border-[#262626] relative">
                  <r.icon className="text-[#7A7A7A] group-hover:text-[#F5F5F5] group-hover:scale-110 transition-all duration-300 mb-4" size={28} strokeWidth={1.5} />
                  <div className="font-bold uppercase tracking-[0.12em] text-[13px] mb-1.5 group-hover:text-[#F5F5F5] transition-colors">{r.label}</div>
                  <div className="text-[11px] text-[#9A9A9A] font-mono mb-3 leading-relaxed">{r.desc}</div>
                  <div className="text-[10px] text-[#5A5A5A] font-mono uppercase tracking-[0.15em] truncate group-hover:text-[#9A9A9A] transition-colors">{r.user?.name}</div>
                  <div className="absolute bottom-0 left-0 h-px bg-[#F5F5F5] w-0 group-hover:w-full transition-all duration-500" />
                </button>
              ))}
            </div>
          </div>
          <div className="text-center mt-8 sm:mt-10 text-[10px] text-[#5A5A5A] font-mono uppercase tracking-[0.3em]">⟶ Select role to enter</div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// SHELL — responsive header with mobile-collapsing nav
// ============================================================================
function Shell({ user, role, onLogout, children, nav, active, onNav }) {
  const roleLabel = {
    founder:"Founder", general_manager:"General Manager", coaches_manager:"Coaches Manager",
    classes_manager:"Classes Manager", accountant:"Accountant", coach:"Coach", front_desk:"Front Desk",
  }[role] || role;

  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#F0F0F0]">
      <header className="border-b border-[#262626] bg-[#0A0A0A]/95 backdrop-blur-md sticky top-0 z-40 print:hidden">
        <div className="px-4 sm:px-7 py-3 sm:py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <LA7Logo size={26} className="text-[#F5F5F5] shrink-0" />
            <div className="h-5 sm:h-6 w-px bg-[#3A3A3A] hidden sm:block" />
            <span className="text-[11px] text-[#7A7A7A] font-mono uppercase tracking-[0.25em] hidden sm:inline truncate">{roleLabel}</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right hidden md:block">
              <div className="text-[13px] font-bold tracking-wide truncate max-w-[180px]">{user?.name}</div>
              <div className="text-[10px] text-[#9A9A9A] font-mono uppercase tracking-[0.2em] mt-0.5">{roleLabel}</div>
            </div>
            <Btn variant="ghost" size="sm" onClick={onLogout}><LogOut size={13} /><span className="hidden sm:inline">Exit</span></Btn>
          </div>
        </div>
        {nav && nav.length > 0 && (
          <div className="px-4 sm:px-7 border-t border-[#262626]">
            <Tabs tabs={nav} active={active} onChange={(t) => { onNav(t); setMobileOpen(false); }} />
          </div>
        )}
      </header>
      <main className="px-4 sm:px-7 py-6 sm:py-10 max-w-[1500px] mx-auto animate-fade-in">{children}</main>
    </div>
  );
}

// ============================================================================
// REVENUE DASHBOARD — clean (no bg icons)
// ============================================================================
function RevenueDashboard({ perCoach=false, perStaff=false, hideNutrition=false, classOnly=false, coachId=null, title="Revenue", subtitle="Income across packages" }) {
  const { state } = useApp();
  const [scope, setScope] = useState("Day");

  const filterFn = useMemo(() => {
    const today = new Date();
    if (scope === "Day") return (p) => isSameDay(p.datetime, today);
    if (scope === "Month") return (p) => isSameMonth(p.datetime, today);
    return (p) => isSameYear(p.datetime, today);
  }, [scope]);

  // restrict by coach if needed (coach interface — only PT subs they instruct)
  const subIdsByCoach = useMemo(() => {
    if (!coachId) return null;
    return new Set(state.subscriptions.filter(s => s.instructorId === coachId).map(s => s.id));
  }, [state.subscriptions, coachId]);

  const all = state.payments.filter(filterFn);
  let filtered = all;
  if (coachId && subIdsByCoach) filtered = filtered.filter(p => subIdsByCoach.has(p.subscriptionId));
  if (hideNutrition) filtered = filtered.filter(p => p.type !== "Nutrition");
  if (classOnly) filtered = filtered.filter(p => p.type === "Class");

  const sumType = (t) => filtered.filter(p => p.type === t).reduce((s,p) => s + paymentTotal(p), 0);
  const pt = sumType("PT");
  const cls = sumType("Class");
  const nu = (hideNutrition || classOnly) ? 0 : sumType("Nutrition");
  const total = pt + cls + nu;

  return (
    <div className="space-y-7">
      <div className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <h2 className="text-[22px] sm:text-[28px] leading-none font-black uppercase tracking-[0.04em]">{title}</h2>
          <p className="text-[11px] sm:text-[12px] text-[#9A9A9A] font-mono uppercase tracking-[0.22em] mt-2">{subtitle}</p>
        </div>
        <div className="flex border border-[#262626]">
          {["Day","Month","Year"].map(s => (
            <button key={s} onClick={() => setScope(s)}
              className={`px-4 sm:px-6 py-2.5 text-[11px] sm:text-[12px] uppercase tracking-[0.22em] font-bold transition-all duration-200 ${
                scope === s ? "bg-[#F5F5F5] text-black" : "text-[#9A9A9A] hover:text-white hover:bg-[#1A1A1A]"
              }`}>{s}</button>
          ))}
        </div>
      </div>

      {classOnly ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
          <StatCard label="Classes Income" value={fmtMoney(cls)} />
          <StatCard label="Grand Total" value={fmtMoney(cls)} accent />
        </div>
      ) : (
        <div className={`grid grid-cols-2 ${hideNutrition ? "lg:grid-cols-3" : "lg:grid-cols-4"} gap-4 sm:gap-5`}>
          <StatCard label="PT Income" value={fmtMoney(pt)} />
          <StatCard label="Classes Income" value={fmtMoney(cls)} />
          {!hideNutrition && <StatCard label="Nutrition Income" value={fmtMoney(nu)} />}
          <StatCard label="Grand Total" value={fmtMoney(total)} accent />
        </div>
      )}

      {perCoach && (
        <Card>
          <div className="px-5 sm:px-6 py-4 border-b border-[#262626]">
            <h3 className="text-[12px] sm:text-[13px] font-bold uppercase tracking-[0.2em]">PT Income — Per Coach</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[480px]">
              <thead className="bg-[#0A0A0A]">
                <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                  <th className="px-5 sm:px-6 py-3.5">Coach</th>
                  <th className="px-5 sm:px-6 py-3.5">Specialization</th>
                  <th className="px-5 sm:px-6 py-3.5 text-right">PT Income ({scope})</th>
                </tr>
              </thead>
              <tbody>
                {state.coaches.map(c => {
                  const subIds = state.subscriptions.filter(s => s.instructorId===c.id && s.type==="PT").map(s => s.id);
                  const income = filtered.filter(p => p.type==="PT" && subIds.includes(p.subscriptionId)).reduce((s,p) => s + paymentTotal(p), 0);
                  return (
                    <tr key={c.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                      <td className="px-5 sm:px-6 py-3.5 font-bold text-[13px]">{c.name}</td>
                      <td className="px-5 sm:px-6 py-3.5 text-[#9A9A9A] text-[12px]">{c.specialization}</td>
                      <td className="px-5 sm:px-6 py-3.5 text-right font-mono text-[#F5F5F5]">{fmtMoney(income)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {classOnly && (
        <Card>
          <div className="px-5 sm:px-6 py-4 border-b border-[#262626]">
            <h3 className="text-[12px] sm:text-[13px] font-bold uppercase tracking-[0.2em]">Class Income — Per Instructor</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[480px]">
              <thead className="bg-[#0A0A0A]">
                <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                  <th className="px-5 sm:px-6 py-3.5">Instructor</th>
                  <th className="px-5 sm:px-6 py-3.5 text-right">Active Class Subs</th>
                  <th className="px-5 sm:px-6 py-3.5 text-right">Income ({scope})</th>
                </tr>
              </thead>
              <tbody>
                {state.coaches.map(c => {
                  const classSubs = state.subscriptions.filter(s => s.instructorId===c.id && s.type==="Class");
                  const subIds = classSubs.map(s => s.id);
                  const activeSubs = classSubs.filter(s => subStatus(s) === "active").length;
                  const income = filtered.filter(p => p.type==="Class" && subIds.includes(p.subscriptionId)).reduce((s,p) => s + paymentTotal(p), 0);
                  return (
                    <tr key={c.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                      <td className="px-5 sm:px-6 py-3.5 font-bold text-[13px]">{c.name}</td>
                      <td className="px-5 sm:px-6 py-3.5 text-right font-mono text-[#9A9A9A]">{activeSubs}</td>
                      <td className="px-5 sm:px-6 py-3.5 text-right font-mono text-[#F5F5F5]">{fmtMoney(income)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {perStaff && (
        <Card>
          <div className="px-5 sm:px-6 py-4 border-b border-[#262626]">
            <h3 className="text-[12px] sm:text-[13px] font-bold uppercase tracking-[0.2em]">Front Desk — Activity ({scope})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[420px]">
              <thead className="bg-[#0A0A0A]">
                <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                  <th className="px-5 sm:px-6 py-3.5">Staff</th>
                  <th className="px-5 sm:px-6 py-3.5 text-right">Check-ins</th>
                  <th className="px-5 sm:px-6 py-3.5 text-right">Subs Created</th>
                </tr>
              </thead>
              <tbody>
                {state.staff.filter(s => s.role === "front_desk").map(st => {
                  const cnt = state.attendance.filter(a => a.deductedBy === st.id && filterFn(a)).length;
                  const subs = state.payments.filter(p => p.recordedBy === st.id && filterFn(p)).length;
                  return (
                    <tr key={st.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                      <td className="px-5 sm:px-6 py-3.5 font-bold text-[13px]">{st.name}</td>
                      <td className="px-5 sm:px-6 py-3.5 text-right font-mono text-[#F5F5F5]">{cnt}</td>
                      <td className="px-5 sm:px-6 py-3.5 text-right font-mono text-[#F5F5F5]">{subs}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

// ============================================================================
// INVOICE PRINT VIEW
// ============================================================================
function InvoicePrint({ payment, member, subscription, coach, recordedBy, allPayments, onClose }) {
  const { state } = useApp();
  const [lightbox, setLightbox] = useState(false);
  const invoiceNo = invoiceNumber(payment, allPayments);
  const total = paymentTotal(payment);
  const splits = (payment.splits && payment.splits.length) ? payment.splits : [{ method: payment.method, amount: payment.amount }];
  const discount = Number(payment.discount || 0);
  // VAT 14% — back-calculated so total = subtotal + VAT
  const VAT_RATE = 0.14;
  const subtotal = Math.round((total / (1 + VAT_RATE)) * 100) / 100;
  const vat = Math.round((total - subtotal) * 100) / 100;

  // Membership ID — derived stable identifier from member id
  const membershipId = member ? `D5-${String(member.id).replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase().padStart(4, "0")}` : "—";

  const d = new Date(payment.datetime);
  const datePart = `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
  const timePart = `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;

  const startDate = subscription ? new Date(subscription.startDate) : d;
  const endDate = subscription ? new Date(subscription.endDate) : d;
  const fmtDMY = (dt) => `${dt.getDate()}/${dt.getMonth()+1}/${dt.getFullYear()}`;

  // Reference uses Bank Transfer label for the paid amount line
  const bankTransferAmount = splits.find(s => s.method === "Bank Transfer")?.amount || 0;
  const cashAmount = splits.find(s => s.method === "Cash")?.amount || 0;
  const visaAmount = splits.find(s => s.method === "Visa")?.amount || 0;

  const handlePrint = () => window.print();

  return (
    <div className="print-area">
      {/* Toolbar (hidden on print) */}
      <div className="flex flex-wrap justify-between items-center gap-3 mb-5 print:hidden">
        <Btn variant="ghost" size="sm" onClick={onClose}><ArrowLeft size={14} />Back</Btn>
        <div className="flex gap-2">
          <Btn variant="primary" onClick={handlePrint}><Printer size={14} />Print Invoice</Btn>
        </div>
      </div>

      {/* A4 sheet — replicating the reference design */}
      <div
        className="invoice-sheet mx-auto bg-white shadow-2xl print:shadow-none"
        style={{
          width: "100%",
          maxWidth: "210mm",
          minHeight: "297mm",
          color: "#222",
          fontFamily: "'Helvetica Neue', Arial, sans-serif",
          padding: "32px 36px",
          position: "relative",
          fontSize: 13,
          lineHeight: 1.5,
        }}
      >
        {/* ====== TOP HEADER ROW ====== */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 }}>
          {/* Left: Invoice / # / Date / PAID stamp */}
          <div style={{ flex: 1, position: "relative" }}>
            <h1 style={{ fontSize: 28, fontWeight: 400, color: "#222", margin: 0, marginBottom: 6, letterSpacing: "-0.5px" }}>
              Invoice
            </h1>
            <div style={{ fontSize: 14, color: "#c0392b", fontWeight: 500, marginBottom: 4 }}>
              #{invoiceNo}
            </div>
            <div style={{ fontSize: 12, color: "#555" }}>
              Date :{datePart} {timePart}
            </div>

            {/* PAID stamp — tilted green */}
            <div
              style={{
                position: "absolute",
                top: 18,
                left: 200,
                transform: "rotate(-12deg)",
                border: "3px solid #2e7d32",
                color: "#2e7d32",
                padding: "6px 22px",
                fontSize: 28,
                fontWeight: 700,
                letterSpacing: "2px",
                fontFamily: "'Helvetica Neue', Arial, sans-serif",
                opacity: 0.92,
              }}
            >
              PAID
            </div>
          </div>

          {/* Right: branch info */}
          <div style={{ textAlign: "right", minWidth: 200 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: "#222", marginBottom: 4 }}>LA7-DISTRICT 5</div>
            <div style={{ fontSize: 11, color: "#888", letterSpacing: "0.5px", marginBottom: 2 }}>BRANCH</div>
            <div style={{ fontSize: 13, color: "#444", marginTop: 6 }}>New Cairo</div>
          </div>
        </div>

        {/* Thin divider */}
        <div style={{ height: 1, background: "#e5e5e5", margin: "18px 0 24px" }} />

        {/* ====== INVOICE TO + PAYMENT SUMMARY ====== */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 32, marginBottom: 28 }}>
          {/* Left column: Invoice To */}
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#222", marginBottom: 10 }}>Invoice To</div>
            <div style={{ fontSize: 16, fontWeight: 600, color: "#222", marginBottom: 14 }}>
              {member?.name || "—"}
            </div>
            <table style={{ borderCollapse: "collapse" }}>
              <tbody>
                {coach && (
                  <tr>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12, verticalAlign: "top" }}>Assigned for:</td>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#222", fontWeight: 500 }}>{coach.name}</td>
                  </tr>
                )}
                <tr>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Invoice Date:</td>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#222" }}>{fmtDMY(d)}</td>
                </tr>
                <tr>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Start Date:</td>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#222" }}>{fmtDMY(startDate)}</td>
                </tr>
                <tr>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>End Date:</td>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#222" }}>{fmtDMY(endDate)}</td>
                </tr>
                <tr>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Membership ID :</td>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#222", fontWeight: 500 }}>{membershipId}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Right column: Payments / Discount / Methods / Balance */}
          <div>
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <tbody>
                <tr>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Payments:</td>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#222", textAlign: "right", fontWeight: 500 }}>
                    {(total + discount).toFixed(3)} EGP
                  </td>
                </tr>
                {discount > 0 && (
                  <tr>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Discount:</td>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#222", textAlign: "right" }}>
                      {discount.toLocaleString()} EGP
                    </td>
                  </tr>
                )}
                {bankTransferAmount > 0 && (
                  <tr>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Bank Transfer:</td>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#222", textAlign: "right" }}>
                      {bankTransferAmount.toFixed(3)} EGP
                    </td>
                  </tr>
                )}
                {cashAmount > 0 && (
                  <tr>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Cash:</td>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#222", textAlign: "right" }}>
                      {cashAmount.toFixed(3)} EGP
                    </td>
                  </tr>
                )}
                {visaAmount > 0 && (
                  <tr>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Visa:</td>
                    <td style={{ padding: "3px 0", fontSize: 13, color: "#222", textAlign: "right" }}>
                      {visaAmount.toFixed(3)} EGP
                    </td>
                  </tr>
                )}
                <tr>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#555", paddingRight: 12 }}>Balance Due:</td>
                  <td style={{ padding: "3px 0", fontSize: 13, color: "#222", textAlign: "right", fontWeight: 500 }}>
                    {total.toLocaleString()} EGP
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* ====== LINE ITEMS TABLE ====== */}
        <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 24 }}>
          <thead>
            <tr style={{ borderTop: "1px solid #d5d5d5", borderBottom: "1px solid #d5d5d5" }}>
              <th style={{ padding: "10px 8px", textAlign: "left", fontSize: 12, color: "#555", fontWeight: 600 }}>Description</th>
              <th style={{ padding: "10px 8px", textAlign: "center", fontSize: 12, color: "#555", fontWeight: 600, width: 60 }}>QTY</th>
              <th style={{ padding: "10px 8px", textAlign: "center", fontSize: 12, color: "#555", fontWeight: 600, width: 80 }}>Unit</th>
              <th style={{ padding: "10px 8px", textAlign: "right", fontSize: 12, color: "#555", fontWeight: 600, width: 110 }}>Rate</th>
              <th style={{ padding: "10px 8px", textAlign: "right", fontSize: 12, color: "#555", fontWeight: 600, width: 110 }}>Total</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{ borderBottom: "1px solid #e5e5e5" }}>
              <td style={{ padding: "14px 8px", fontSize: 13, color: "#222" }}>
                {subscription?.packageName || "Service"} - {payment.type} Membership - {subscription ? Math.max(1, daysBetween(subscription.startDate, subscription.endDate)) : "—"} Days
              </td>
              <td style={{ padding: "14px 8px", textAlign: "center", fontSize: 13, color: "#222" }}>1</td>
              <td style={{ padding: "14px 8px", textAlign: "center", fontSize: 13, color: "#222" }}>Each</td>
              <td style={{ padding: "14px 8px", textAlign: "right", fontSize: 13, color: "#222" }}>
                {(total + discount).toFixed(3)}
              </td>
              <td style={{ padding: "14px 8px", textAlign: "right", fontSize: 13, color: "#222" }}>
                {(total + discount).toFixed(3)}
              </td>
            </tr>
          </tbody>
        </table>

        {/* ====== TOTALS BLOCK (right-aligned) ====== */}
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 32 }}>
          <table style={{ borderCollapse: "collapse", minWidth: 280 }}>
            <tbody>
              <tr>
                <td style={{ padding: "6px 12px 6px 0", fontSize: 13, color: "#555", textAlign: "right" }}>Subtotal:</td>
                <td style={{ padding: "6px 0", fontSize: 13, color: "#222", textAlign: "right", minWidth: 110 }}>
                  {subtotal.toFixed(2)} EGP
                </td>
              </tr>
              <tr>
                <td style={{ padding: "6px 12px 6px 0", fontSize: 13, color: "#555", textAlign: "right" }}>VAT (14.00%):</td>
                <td style={{ padding: "6px 0", fontSize: 13, color: "#222", textAlign: "right" }}>
                  {vat.toFixed(2)} EGP
                </td>
              </tr>
              <tr style={{ borderTop: "1px solid #d5d5d5" }}>
                <td style={{ padding: "10px 12px 6px 0", fontSize: 14, color: "#222", textAlign: "right", fontWeight: 600 }}>Invoice Total :</td>
                <td style={{ padding: "10px 0 6px", fontSize: 14, color: "#222", textAlign: "right", fontWeight: 600 }}>
                  {total.toLocaleString()} EGP
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Bank transfer receipt — only on screen, optional on print */}
        {payment.bankTransferImage && (
          <div className="print:hidden" style={{ marginTop: 36, paddingTop: 18, borderTop: "1px solid #e5e5e5" }}>
            <div style={{ fontSize: 11, color: "#888", marginBottom: 8, letterSpacing: "0.5px", textTransform: "uppercase" }}>Bank Transfer Receipt</div>
            <button type="button" onClick={() => setLightbox(true)} style={{ display: "inline-block", padding: 0, border: "1px solid #d5d5d5", background: "#fafafa", cursor: "pointer", maxWidth: 220 }}>
              <img src={payment.bankTransferImage} alt="Receipt" style={{ display: "block", width: "100%", height: 140, objectFit: "cover" }} />
            </button>
          </div>
        )}

        {/* Footer URL — matches reference */}
        <div style={{ position: "absolute", bottom: 18, left: 36, right: 36, display: "flex", justifyContent: "space-between", fontSize: 10, color: "#999" }}>
          <span>https://la7.gym/dashboard/lead?search={member?.name?.split(" ")[0] || ""}</span>
          <span>{datePart}, {d.getHours() >= 12 ? `${((d.getHours()-1)%12)+1}:${String(d.getMinutes()).padStart(2,"0")} PM` : `${d.getHours() || 12}:${String(d.getMinutes()).padStart(2,"0")} AM`}</span>
        </div>
        <div style={{ position: "absolute", bottom: 6, right: 36, fontSize: 10, color: "#999" }}>Page 1 of 1</div>
      </div>

      {lightbox && <ImageLightbox src={payment.bankTransferImage} onClose={() => setLightbox(false)} caption="Bank Transfer Receipt" />}
    </div>
  );
}

// ============================================================================
// MEMBER PROFILE
// ============================================================================
function MemberProfile({ memberId, onBack, allowDeduct=false, deductedBy, deducterRole=null, hideNutrition=false, allowAddSubscription=false, viewerRole=null, viewerId=null, requirePin=false }) {
  const { state, dispatch, toast } = useApp();
  const [tab, setTab] = useState("Overview");
  const [confirmDeduct, setConfirmDeduct] = useState(null);
  const [showAddSub, setShowAddSub] = useState(false);
  const [printPay, setPrintPay] = useState(null);
  const [detailPayment, setDetailPayment] = useState(null);

  const member = state.members.find(m => m.id === memberId);
  if (!member) return <Empty>Member not found</Empty>;

  const allSubs = state.subscriptions.filter(s => s.memberId === memberId);
  const subs = hideNutrition ? allSubs.filter(s => s.type !== "Nutrition") : allSubs;
  const subIdsVisible = new Set(subs.map(s => s.id));
  const allPays = state.payments.filter(p => p.memberId === memberId);
  const pays = (hideNutrition ? allPays.filter(p => p.type !== "Nutrition") : allPays)
    .sort((a,b) => new Date(b.datetime) - new Date(a.datetime));
  const allAtts = state.attendance.filter(a => a.memberId === memberId);
  const atts = (hideNutrition ? allAtts.filter(a => subIdsVisible.has(a.subscriptionId)) : allAtts)
    .sort((a,b) => new Date(b.datetime) - new Date(a.datetime));

  const activeSubs = subs.filter(s => subStatus(s) === "active");
  const expiringSubs = activeSubs.filter(isExpiringSoon);

  // Cooldown check — only normal coaches are restricted
  const cooldownInfo = (sub) => {
    if (deducterRole !== "coach") return { blocked: false };
    const last = sub.lastDeductionByCoach?.[viewerId];
    if (!last) return { blocked: false };
    const hrs = hoursBetween(last, new Date());
    if (hrs >= COACH_COOLDOWN_HOURS) return { blocked: false };
    return { blocked: true, hoursLeft: Math.ceil(COACH_COOLDOWN_HOURS - hrs), lastAt: last };
  };

  // Centralized permission check — frontend mirrors reducer enforcement
  const canDeduct = (sub) => allowDeduct && canDeductSubscription(deducterRole, sub.type);

  const requestDeduct = (sub) => {
    if (!canDeduct(sub)) { toast("Unauthorized — your role cannot deduct this session type"); return; }
    if (sub.sessionsRemaining <= 0) { toast("Cannot deduct — no sessions remaining"); return; }
    const cd = cooldownInfo(sub);
    if (cd.blocked) { toast(`Cooldown — try again in ${cd.hoursLeft}h`); return; }
    setConfirmDeduct(sub);
  };

  const performDeduct = (sub) => {
    const cooldownKey = deducterRole === "coach" ? viewerId : null;
    dispatch({ type:"DEDUCT_SESSION", subscriptionId: sub.id, memberId, deductedBy, cooldownKey });
    toast(`Session deducted for ${member.name}`);
  };

  const coachName = (id) => state.coaches.find(c => c.id === id)?.name || "—";
  const staffName = (id) => state.staff.find(s => s.id === id)?.name || state.coaches.find(c => c.id === id)?.name || "—";

  if (printPay) {
    const sub = state.subscriptions.find(s => s.id === printPay.subscriptionId);
    const coach = state.coaches.find(c => c.id === sub?.instructorId);
    const recordedBy = state.staff.find(s => s.id === printPay.recordedBy);
    return <InvoicePrint payment={printPay} member={member} subscription={sub} coach={coach} recordedBy={recordedBy} allPayments={state.payments} onClose={() => setPrintPay(null)} />;
  }

  return (
    <div className="space-y-7">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
          {onBack && <Btn variant="ghost" size="sm" onClick={onBack}><ArrowLeft size={14} /><span className="hidden sm:inline">Back</span></Btn>}
          <div className="flex-1 min-w-0">
            <h2 className="text-[22px] sm:text-[28px] leading-tight font-black uppercase tracking-[0.04em] break-words">{member.name}</h2>
            <p className="text-[12px] text-[#9A9A9A] font-mono mt-2 flex items-center gap-2">
              <Phone size={12} /> {member.phone}
            </p>
          </div>
        </div>
        {allowAddSubscription && (
          <Btn variant="primary" size="sm" onClick={() => setShowAddSub(true)}><Plus size={14} />New Subscription</Btn>
        )}
      </div>

      {expiringSubs.length > 0 && (
        <WarningBanner>
          {expiringSubs.length} subscription{expiringSubs.length > 1 ? "s" : ""} expiring soon (≤3 sessions or ≤7 days)
        </WarningBanner>
      )}

      <Tabs tabs={["Overview", "Payment History", "Attendance History"]} active={tab} onChange={setTab} />

      {tab === "Overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
          {subs.length === 0 && <Empty>No subscriptions</Empty>}
          {subs.map(sub => {
            const status = subStatus(sub);
            const expiring = isExpiringSoon(sub);
            const daysLeft = daysBetween(new Date(), sub.endDate);
            const cd = cooldownInfo(sub);
            return (
              <Card key={sub.id} className="p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="min-w-0">
                    <div className="text-[10px] text-[#9A9A9A] uppercase tracking-[0.18em] font-mono mb-1.5">{sub.type}</div>
                    <div className="font-bold text-[14px] sm:text-[15px] break-words">{sub.packageName}</div>
                    <div className="text-[12px] text-[#9A9A9A] mt-1 font-mono">Coach: {coachName(sub.instructorId)}</div>
                  </div>
                  <StatusBadge status={status} />
                </div>
                <div className="grid grid-cols-2 gap-3 my-4 pt-4 border-t border-[#262626]">
                  <div>
                    <div className="text-[10px] text-[#9A9A9A] uppercase tracking-[0.18em] font-mono mb-1">Sessions</div>
                    <div className="font-mono text-[18px]"><span className="text-[#F5F5F5]">{sub.sessionsRemaining}</span> <span className="text-[#5A5A5A]">/ {sub.totalSessions}</span></div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#9A9A9A] uppercase tracking-[0.18em] font-mono mb-1">Expires</div>
                    <div className="font-mono text-[14px]">{fmtDate(sub.endDate)}</div>
                    <div className="text-[11px] text-[#7A7A7A] font-mono">{daysLeft > 0 ? `${daysLeft}d left` : "expired"}</div>
                  </div>
                </div>
                {expiring && status === "active" && (
                  <WarningBanner>
                    {sub.sessionsRemaining <= 3 && `Only ${sub.sessionsRemaining} sessions left.`}
                    {daysLeft <= 7 && daysLeft > 0 && ` Ends in ${daysLeft} days.`}
                  </WarningBanner>
                )}
                {cd.blocked && (
                  <div className="mt-3 text-[11px] font-mono text-[#7A7A7A] flex items-center gap-2">
                    <Clock size={12} />Cooldown active — {cd.hoursLeft}h remaining
                  </div>
                )}
                {allowDeduct && canDeduct(sub) && status === "active" && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Btn variant="primary" size="sm" onClick={() => requestDeduct(sub)} disabled={sub.sessionsRemaining <= 0 || cd.blocked}>
                      <Activity size={12} />Deduct Session
                    </Btn>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {tab === "Payment History" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[680px]">
              <thead className="bg-[#0A0A0A]">
                <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                  <th className="px-5 py-3.5">Invoice #</th>
                  <th className="px-5 py-3.5">Date / Time</th>
                  <th className="px-5 py-3.5">Type</th>
                  <th className="px-5 py-3.5">Method</th>
                  <th className="px-5 py-3.5">Recorded By</th>
                  <th className="px-5 py-3.5 text-right">Amount</th>
                  <th className="px-5 py-3.5"></th>
                </tr>
              </thead>
              <tbody>
                {pays.length === 0 && <tr><td colSpan={7} className="px-5 py-8 text-center text-[#9A9A9A]">No payments</td></tr>}
                {pays.map(p => (
                  <tr key={p.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                    <td className="px-5 py-3 font-mono text-[11px] text-[#E5E5E5]">{invoiceNumber(p, state.payments)}</td>
                    <td className="px-5 py-3 font-mono text-[11px]">{fmtDateTime(p.datetime)}</td>
                    <td className="px-5 py-3 text-[12px]">{p.type}</td>
                    <td className="px-5 py-3 text-[12px]">
                      <div className="flex items-center gap-2">
                        <span>{paymentMethodLabel(p)}</span>
                        {p.bankTransferImage && <span title="Bank transfer receipt"><Receipt size={11} className="text-[#F5F5F5]" /></span>}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-[12px] text-[#9A9A9A]">{staffName(p.recordedBy)}</td>
                    <td className="px-5 py-3 text-right font-mono text-[#F5F5F5]">{fmtMoney(paymentTotal(p))}</td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-1">
                        <Btn variant="ghost" size="sm" onClick={() => setDetailPayment(p)} title="View details"><Eye size={12} /></Btn>
                        <Btn variant="ghost" size="sm" onClick={() => setPrintPay(p)} title="Print invoice"><Printer size={12} /></Btn>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "Attendance History" && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[480px]">
              <thead className="bg-[#0A0A0A]">
                <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                  <th className="px-5 py-3.5">Date / Time</th>
                  <th className="px-5 py-3.5">Subscription</th>
                  <th className="px-5 py-3.5">Logged By</th>
                </tr>
              </thead>
              <tbody>
                {atts.length === 0 && <tr><td colSpan={3} className="px-5 py-8 text-center text-[#9A9A9A]">No check-ins</td></tr>}
                {atts.map(a => {
                  const sub = subs.find(s => s.id === a.subscriptionId);
                  return (
                    <tr key={a.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                      <td className="px-5 py-3 font-mono text-[11px]">{fmtDateTime(a.datetime)}</td>
                      <td className="px-5 py-3 text-[12px]">{sub?.packageName || "—"}</td>
                      <td className="px-5 py-3 text-[12px] text-[#9A9A9A]">{staffName(a.deductedBy)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <ConfirmModal
        open={!!confirmDeduct}
        onClose={() => setConfirmDeduct(null)}
        onConfirm={() => performDeduct(confirmDeduct)}
        title="Confirm Session Deduction"
        message={confirmDeduct ? `Deduct 1 session from ${confirmDeduct.packageName}? After this, ${confirmDeduct.sessionsRemaining - 1} session(s) will remain.` : ""}
        confirmText="Deduct Session"
        danger={false}
      />

      <Modal open={showAddSub} onClose={() => setShowAddSub(false)} title="New Subscription">
        <AddSubscriptionForm
          presetMember={member}
          onClose={() => setShowAddSub(false)}
          recordedBy={deductedBy}
          requirePin={requirePin}
        />
      </Modal>

      <PaymentDetailModal payment={detailPayment} onClose={() => setDetailPayment(null)} onPrint={(p) => setPrintPay(p)} />
    </div>
  );
}

// ============================================================================
// PAYMENT CONFIRM MODAL — 4-digit PIN entry per employee for accountability
// ============================================================================
// PIN architecture: each staff member has a `paymentPin` field. Default = "0000"
// for presentation. Each front-desk gets unique PIN later (just edit user record).
// PIN check happens here on the frontend AND in the reducer (via verified flag).
function PaymentConfirmModal({ open, onClose, onVerified, employeeId, amount }) {
  const { state, toast } = useApp();
  const [digits, setDigits] = useState(["", "", "", ""]);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);
  const inputs = useRef([]);

  useEffect(() => {
    if (open) {
      setDigits(["", "", "", ""]);
      setError("");
      setTimeout(() => inputs.current[0]?.focus(), 150);
    }
  }, [open]);

  const employee = state.staff.find(s => s.id === employeeId);

  const handleChange = (i, val) => {
    const v = val.replace(/[^0-9]/g, "").slice(0, 1);
    const next = [...digits]; next[i] = v; setDigits(next);
    setError("");
    if (v && i < 3) inputs.current[i+1]?.focus();
    if (i === 3 && v) setTimeout(() => verify(next), 80);
  };

  const handleKey = (i, e) => {
    if (e.key === "Backspace" && !digits[i] && i > 0) inputs.current[i-1]?.focus();
    if (e.key === "Enter") verify(digits);
  };

  const handlePaste = (e) => {
    const txt = (e.clipboardData.getData("text") || "").replace(/[^0-9]/g, "").slice(0, 4);
    if (txt.length === 4) {
      e.preventDefault();
      const next = txt.split("");
      setDigits(next);
      setTimeout(() => verify(next), 80);
    }
  };

  const verify = (current) => {
    const entered = current.join("");
    if (entered.length < 4) { setError("Enter all 4 digits"); return; }
    const expected = employee?.paymentPin || "0000";
    if (entered !== expected) {
      setError("Incorrect PIN");
      setShake(true);
      setTimeout(() => setShake(false), 400);
      setDigits(["", "", "", ""]);
      inputs.current[0]?.focus();
      return;
    }
    onVerified();
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[55] bg-black/90 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in" onClick={onClose}>
      <div className={`bg-[#141414] border border-[#3A3A3A] w-full max-w-md animate-scale-in shadow-2xl ${shake ? "animate-shake" : ""}`} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-[#262626] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ShieldCheck size={18} className="text-[#F5F5F5]" />
            <h3 className="font-bold uppercase tracking-[0.18em] text-[13px]">Payment Verification</h3>
          </div>
          <button onClick={onClose} className="text-[#9A9A9A] hover:text-white transition-colors"><X size={18} /></button>
        </div>
        <div className="p-7">
          <div className="text-center mb-7">
            <div className="text-[10px] uppercase tracking-[0.25em] text-[#9A9A9A] font-mono mb-2">Confirming Employee</div>
            <div className="text-[15px] font-bold">{employee?.name || "—"}</div>
            <div className="text-[10px] text-[#7A7A7A] font-mono uppercase tracking-[0.2em] mt-1">Front Desk</div>
            <div className="mt-5 pt-5 border-t border-[#262626]">
              <div className="text-[10px] uppercase tracking-[0.25em] text-[#9A9A9A] font-mono mb-1">Total Amount</div>
              <div className="text-[24px] font-mono font-bold text-[#F5F5F5]">{fmtMoney(amount)}</div>
            </div>
          </div>

          <div className="text-[11px] text-[#9A9A9A] uppercase tracking-[0.2em] font-mono text-center mb-4">Enter 4-digit Payment PIN</div>

          <div className="flex justify-center gap-3 mb-3" onPaste={handlePaste}>
            {digits.map((d, i) => (
              <input
                key={i}
                ref={el => inputs.current[i] = el}
                type="password"
                inputMode="numeric"
                maxLength={1}
                value={d}
                onChange={(e) => handleChange(i, e.target.value)}
                onKeyDown={(e) => handleKey(i, e)}
                className={`w-14 h-16 text-center text-2xl font-mono font-bold bg-[#0A0A0A] border-2 ${error ? "border-red-500" : (d ? "border-[#F5F5F5]" : "border-[#2A2A2A]")} text-[#F5F5F5] outline-none transition-all duration-150 focus:border-[#F5F5F5]`}
                autoComplete="off"
              />
            ))}
          </div>

          {error && <div className="text-center text-[12px] text-red-400 font-mono mb-3">{error}</div>}

          <div className="text-center text-[10px] text-[#5A5A5A] font-mono uppercase tracking-[0.2em] mt-6">
            Demo PIN: 0000
          </div>

          <div className="flex justify-end gap-3 mt-6 pt-5 border-t border-[#262626] flex-wrap">
            <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
            <Btn variant="primary" onClick={() => verify(digits)}><Check size={14} />Confirm Payment</Btn>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// ADD SUBSCRIPTION FORM — fixed layout, partial payments, presetMember support
// ============================================================================
function AddSubscriptionForm({ onClose, presetMember=null, recordedBy=null, requirePin=false }) {
  const { state, dispatch, toast } = useApp();
  const [memberMode, setMemberMode] = useState(presetMember ? "existing" : "existing");
  const [memberId, setMemberId] = useState(presetMember?.id || "");
  const [search, setSearch] = useState(presetMember?.name || "");
  const [newName, setNewName] = useState("");
  const [phone, setPhone] = useState("");
  const [coachId, setCoachId] = useState(state.coaches[0]?.id || "");
  const [type, setType] = useState("PT");
  const [pkgIdx, setPkgIdx] = useState(0);
  const [totalSessions, setTotalSessions] = useState(8);
  const [startDate, setStartDate] = useState(fmtDate(todayISO()));
  const [days, setDays] = useState(30);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  // Read live packages from state — supports founder edits
  const packagesByType = useMemo(() => {
    const grouped = { PT: [], Class: [], Nutrition: [] };
    state.packages.forEach(p => { if (grouped[p.type]) grouped[p.type].push(p); });
    return grouped;
  }, [state.packages]);

  // Partial payment splits — at least one row
  const [splits, setSplits] = useState([{ method: "Cash", amount: 3200 }]);
  const [discount, setDiscount] = useState(0);
  const [receiptImg, setReceiptImg] = useState(null);
  const fileRef = useRef();

  const dSearch = useDebounce(search, 200);
  const filteredMembers = useMemo(() =>
    state.members.filter(m =>
      !dSearch || m.name.toLowerCase().includes(dSearch.toLowerCase()) || m.phone.includes(dSearch)
    ).slice(0, 6), [state.members, dSearch]);

  const totalAmount = splits.reduce((s, x) => s + Number(x.amount || 0), 0);
  const needsReceipt = splits.some(s => s.method === "Bank Transfer" && Number(s.amount) > 0);

  const onTypeChange = (t) => {
    setType(t); setPkgIdx(0);
    const pkg = packagesByType[t][0];
    if (pkg) {
      setTotalSessions(pkg.sessions); setDays(pkg.days);
      setSplits([{ method: splits[0]?.method || "Cash", amount: pkg.price }]);
    }
  };

  const onPkgChange = (i) => {
    setPkgIdx(i);
    const pkg = packagesByType[type][i];
    if (pkg) {
      setTotalSessions(pkg.sessions); setDays(pkg.days);
      setSplits([{ method: splits[0]?.method || "Cash", amount: pkg.price }]);
    }
  };

  const updateSplit = (i, key, val) => {
    setSplits(splits.map((s, idx) => idx === i ? { ...s, [key]: key === "amount" ? Number(val || 0) : val } : s));
  };
  const addSplit = () => {
    if (splits.length >= 3) return;
    const remaining = Math.max(0, (packagesByType[type][pkgIdx]?.price || 0) - totalAmount);
    setSplits([...splits, { method: "Cash", amount: remaining }]);
  };
  const removeSplit = (i) => { if (splits.length > 1) setSplits(splits.filter((_, idx) => idx !== i)); };

  const onFile = (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => setReceiptImg(reader.result);
    reader.readAsDataURL(f);
  };

  // Step 1 — validate inputs. If front desk, gate the actual commit behind PIN modal.
  const requestSubmit = () => {
    let mid = memberId;
    if (!presetMember && memberMode === "new") {
      if (!newName.trim() || !phone.trim()) { toast("Name and phone required"); return; }
    } else if (!mid) { toast("Select a member"); return; }
    if (totalAmount <= 0) { toast("Enter payment amount"); return; }
    if (needsReceipt && !receiptImg) { toast("Receipt image required for Bank Transfer"); return; }

    if (requirePin) {
      setPinModalOpen(true);
    } else {
      finalizeSubmit();
    }
  };

  // Step 2 — actually commit after validation/PIN check passed.
  const finalizeSubmit = (verifiedAt = null) => {
    let mid = memberId;
    if (!presetMember && memberMode === "new") {
      mid = "m" + uid();
      dispatch({ type:"ADD_MEMBER", member: { id: mid, name: newName.trim(), phone: phone.trim() } });
    }

    const start = new Date(startDate);
    const end = new Date(start); end.setDate(end.getDate() + Number(days));

    const subId = uid(); const payId = uid(); const now = todayISO();
    const primaryMethod = splits.length === 1 ? splits[0].method : "Split";

    dispatch({
      type:"ADD_PAYMENT",
      payment: {
        id: payId, memberId: mid, subscriptionId: subId,
        amount: totalAmount, type, method: primaryMethod,
        splits: splits.filter(s => Number(s.amount) > 0),
        discount: Number(discount || 0),
        bankTransferImage: needsReceipt ? receiptImg : null,
        datetime: now, recordedBy: recordedBy || null,
        // Verification audit trail
        requiresVerification: !!requirePin,
        verified: requirePin ? true : false,
        verifiedAt: verifiedAt,
        verifiedBy: requirePin ? recordedBy : null,
      },
    });
    dispatch({
      type:"ADD_SUBSCRIPTION",
      subscription: {
        id: subId, memberId: mid, type,
        instructorId: coachId,
        packageName: packagesByType[type][pkgIdx]?.name || `Custom ${type}`,
        totalSessions: Number(totalSessions),
        sessionsRemaining: Number(totalSessions),
        startDate: start.toISOString(), endDate: end.toISOString(),
        paymentId: payId, lastDeductionByCoach: {},
      },
    });
    toast("Subscription created");
    setPinModalOpen(false);
    onClose();
  };

  const handlePinVerified = () => finalizeSubmit(todayISO());

  return (
    <div className="space-y-5">
      {!presetMember && (
        <>
          <div className="flex flex-wrap gap-2">
            <Btn variant={memberMode === "existing" ? "primary" : "ghost"} size="sm" onClick={() => setMemberMode("existing")}>Existing Member</Btn>
            <Btn variant={memberMode === "new" ? "primary" : "ghost"} size="sm" onClick={() => setMemberMode("new")}>New Member</Btn>
          </div>

          {memberMode === "existing" ? (
            <Field label="Search Member" required>
              <SearchBar value={search} onChange={(e) => { setSearch(e.target.value); setMemberId(""); }} placeholder="Name or phone..." />
              {dSearch && !memberId && (
                <div className="border border-[#262626] mt-1 max-h-44 overflow-y-auto">
                  {filteredMembers.map(m => (
                    <button key={m.id} type="button" onClick={() => { setMemberId(m.id); setSearch(m.name); }}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-[#1F1F1F] transition-colors border-b border-[#262626] last:border-0">
                      <div className="font-bold">{m.name}</div>
                      <div className="text-[11px] text-[#9A9A9A] font-mono">{m.phone}</div>
                    </button>
                  ))}
                  {filteredMembers.length === 0 && <div className="px-4 py-3 text-[12px] text-[#9A9A9A]">No matches</div>}
                </div>
              )}
            </Field>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Full Name" required><Input value={newName} onChange={(e) => setNewName(e.target.value)} /></Field>
              <Field label="Phone" required><Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="010-xxxx-xxxx" /></Field>
            </div>
          )}
        </>
      )}

      {presetMember && (
        <div className="bg-[#0F0F0F] border border-[#262626] px-4 py-3 flex items-center gap-3">
          <UserIcon size={14} className="text-[#9A9A9A]" />
          <span className="text-[13px] font-bold">{presetMember.name}</span>
          <span className="text-[11px] text-[#9A9A9A] font-mono">{presetMember.phone}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Instructor / Trainer" required>
          <Select value={coachId} onChange={(e) => setCoachId(e.target.value)}>
            {state.coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Package Type" required>
          <Select value={type} onChange={(e) => onTypeChange(e.target.value)}>
            <option value="PT">PT</option>
            <option value="Class">Class</option>
            <option value="Nutrition">Nutrition</option>
          </Select>
        </Field>
      </div>

      <Field label="Package" required>
        <Select value={pkgIdx} onChange={(e) => onPkgChange(Number(e.target.value))}>
          {packagesByType[type].map((p, i) => <option key={p.id} value={i}>{p.name} — {fmtMoney(p.price)}</option>)}
        </Select>
      </Field>

      {/* Fixed: stacked sessions + start date + duration with no overlap */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Field label="Total Sessions" required>
          <Input type="number" value={totalSessions} onChange={(e) => setTotalSessions(e.target.value)} min={1} />
        </Field>
        <Field label="Start Date" required>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        <Field label="Duration (days)" required>
          <Input type="number" value={days} onChange={(e) => setDays(e.target.value)} min={1} />
        </Field>
      </div>

      <div className="border-t border-[#262626] pt-5">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div>
            <div className="text-[11px] uppercase tracking-[0.2em] font-bold text-[#F5F5F5]">Payment</div>
            <div className="text-[11px] text-[#7A7A7A] font-mono mt-0.5">Split across multiple methods if needed</div>
          </div>
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">Total</div>
            <div className="text-[18px] font-mono font-bold text-[#F5F5F5]">{fmtMoney(totalAmount)}</div>
          </div>
        </div>

        <div className="space-y-3">
          {splits.map((s, i) => (
            <div key={i} className="grid grid-cols-[1fr_auto_auto] sm:grid-cols-[1fr_1fr_auto] gap-2 sm:gap-3 items-start">
              <Select value={s.method} onChange={(e) => updateSplit(i, "method", e.target.value)} className="min-w-0">
                <option>Cash</option><option>Visa</option><option>Bank Transfer</option>
              </Select>
              <Input type="number" value={s.amount} onChange={(e) => updateSplit(i, "amount", e.target.value)} placeholder="Amount" min={0} className="min-w-0" />
              <Btn variant="ghost" size="sm" onClick={() => removeSplit(i)} disabled={splits.length === 1} title="Remove split"><X size={12} /></Btn>
            </div>
          ))}
        </div>

        <div className="mt-3">
          <Btn variant="ghost" size="sm" onClick={addSplit} disabled={splits.length >= 3}><Plus size={12} />Add Payment Split</Btn>
        </div>

        <div className="mt-4 pt-4 border-t border-[#262626] grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Discount (EGP)" hint="Optional — appears on the invoice">
            <Input type="number" value={discount} onChange={(e) => setDiscount(e.target.value)} min={0} placeholder="0" />
          </Field>
        </div>

        {needsReceipt && (
          <div className="mt-4">
            <Field label="Bank Transfer Receipt" required>
              <input type="file" accept="image/*" ref={fileRef} onChange={onFile}
                className="text-[11px] font-mono text-[#9A9A9A] file:bg-[#2A2A2A] file:border-0 file:text-[#F0F0F0] file:px-3 file:py-2 file:mr-3 file:font-bold file:uppercase file:tracking-wider file:text-[10px] file:cursor-pointer w-full" />
              {receiptImg && <img src={receiptImg} alt="receipt" className="mt-2 max-h-32 border border-[#262626]" />}
            </Field>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-3 pt-2 flex-wrap">
        <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
        <Btn variant="primary" onClick={requestSubmit}>
          {requirePin ? <><Lock size={14} />Verify & Create</> : <><Plus size={14} />Create Subscription</>}
        </Btn>
      </div>

      <PaymentConfirmModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onVerified={handlePinVerified}
        employeeId={recordedBy}
        amount={totalAmount}
      />
    </div>
  );
}

// ============================================================================
// CHECK-IN PANEL — with confirmation
// ============================================================================
function CheckInPanel({ deductedBy }) {
  const { state, dispatch, toast } = useApp();
  const [search, setSearch] = useState("");
  const [pickedId, setPickedId] = useState(null);
  const [confirmSub, setConfirmSub] = useState(null);
  const dSearch = useDebounce(search, 200);

  const matches = useMemo(() => state.members.filter(m =>
    dSearch && (m.name.toLowerCase().includes(dSearch.toLowerCase()) || m.phone.includes(dSearch))
  ).slice(0, 6), [state.members, dSearch]);

  const member = pickedId ? state.members.find(m => m.id === pickedId) : null;
  const classSubs = member ? state.subscriptions.filter(s => s.memberId === member.id && s.type === "Class" && subStatus(s) === "active") : [];

  const performCheckIn = (sub) => {
    if (sub.sessionsRemaining <= 0) { toast("No sessions remaining"); return; }
    dispatch({ type:"DEDUCT_SESSION", subscriptionId: sub.id, memberId: member.id, deductedBy });
    toast(`Checked in ${member.name}`);
  };

  return (
    <Card className="p-5 sm:p-7">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-[13px] font-bold uppercase tracking-[0.2em] flex items-center gap-2">
          <Activity size={14} className="text-[#E5E5E5]" />Member Check-In (Class)
        </h3>
      </div>
      <Field label="Search by Name or Phone">
        <SearchBar value={search} onChange={(e) => { setSearch(e.target.value); setPickedId(null); }} placeholder="Type to search..." />
      </Field>
      {dSearch && !pickedId && (
        <div className="border border-[#262626] mt-3 max-h-56 overflow-y-auto">
          {matches.length === 0 && <div className="px-4 py-3 text-[12px] text-[#9A9A9A]">No members found</div>}
          {matches.map(m => (
            <button key={m.id} type="button" onClick={() => { setPickedId(m.id); setSearch(m.name); }}
              className="w-full text-left px-4 py-3 hover:bg-[#1F1F1F] transition-colors border-b border-[#262626] last:border-0">
              <div className="font-bold text-[13px]">{m.name}</div>
              <div className="text-[11px] text-[#9A9A9A] font-mono">{m.phone}</div>
            </button>
          ))}
        </div>
      )}
      {member && (
        <div className="mt-5 space-y-3">
          <div className="text-[10px] text-[#9A9A9A] uppercase tracking-[0.2em] font-mono">Active Class Subscriptions</div>
          {classSubs.length === 0 && (
            <div className="border border-[#262626] p-4 text-[13px] text-[#9A9A9A] font-mono">No active class subscription for this member.</div>
          )}
          {classSubs.map(sub => {
            const expiring = isExpiringSoon(sub);
            const daysLeft = daysBetween(new Date(), sub.endDate);
            return (
              <div key={sub.id} className="border border-[#262626] p-4 hover:border-[#3A3A3A] transition-colors">
                <div className="flex items-start justify-between gap-3 mb-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="font-bold text-[13px]">{sub.packageName}</div>
                    <div className="text-[11px] text-[#9A9A9A] font-mono mt-1">Sessions: <span className="text-[#F5F5F5]">{sub.sessionsRemaining}</span> / {sub.totalSessions} · Ends {fmtDate(sub.endDate)}</div>
                  </div>
                  <Btn variant="primary" size="sm" onClick={() => setConfirmSub(sub)} disabled={sub.sessionsRemaining <= 0}>
                    <Check size={12} />Check In
                  </Btn>
                </div>
                {expiring && (
                  <WarningBanner>
                    {sub.sessionsRemaining <= 3 && `Only ${sub.sessionsRemaining} sessions left. `}
                    {daysLeft <= 7 && daysLeft > 0 && `Ends in ${daysLeft} days.`}
                  </WarningBanner>
                )}
              </div>
            );
          })}
        </div>
      )}
      <ConfirmModal
        open={!!confirmSub}
        onClose={() => setConfirmSub(null)}
        onConfirm={() => performCheckIn(confirmSub)}
        title="Confirm Check-In"
        message={confirmSub && member ? `Check in ${member.name} for ${confirmSub.packageName}? This will deduct 1 session.` : ""}
        confirmText="Check In"
        danger={false}
      />
    </Card>
  );
}

// ============================================================================
// COACH MEMBERS VIEW — with cooldown awareness
// ============================================================================
function CoachMembersView({ coachId, onOpen, allowDeduct, deductedBy, deducterRole=null, viewerId=null, allowReassign }) {
  const { state, dispatch, toast } = useApp();
  const [filter, setFilter] = useState("All");
  const [reassignSub, setReassignSub] = useState(null);
  const [newCoachId, setNewCoachId] = useState("");
  const [confirmDeduct, setConfirmDeduct] = useState(null);
  const [search, setSearch] = useState("");
  const dSearch = useDebounce(search, 200);

  const subs = state.subscriptions.filter(s => s.instructorId === coachId && s.type !== "Nutrition");
  const filtered = subs.filter(s => filter === "All" ? true : (filter === "Active" ? subStatus(s) === "active" : subStatus(s) === "expired"));

  const memberSearched = (mid) => {
    if (!dSearch) return true;
    const m = state.members.find(x => x.id === mid);
    if (!m) return false;
    const q = dSearch.toLowerCase();
    return m.name.toLowerCase().includes(q) || m.phone.includes(dSearch);
  };

  const byMember = {};
  filtered.forEach(s => {
    if (!memberSearched(s.memberId)) return;
    if (!byMember[s.memberId]) byMember[s.memberId] = [];
    byMember[s.memberId].push(s);
  });

  const cooldownInfo = (sub) => {
    if (deducterRole !== "coach") return { blocked: false };
    const last = sub.lastDeductionByCoach?.[viewerId];
    if (!last) return { blocked: false };
    const hrs = hoursBetween(last, new Date());
    if (hrs >= COACH_COOLDOWN_HOURS) return { blocked: false };
    return { blocked: true, hoursLeft: Math.ceil(COACH_COOLDOWN_HOURS - hrs) };
  };

  const canDeduct = (sub) => allowDeduct && canDeductSubscription(deducterRole, sub.type);

  const requestDeduct = (sub) => {
    if (!canDeduct(sub)) { toast("Unauthorized — your role cannot deduct this session type"); return; }
    if (sub.sessionsRemaining <= 0) { toast("No sessions remaining"); return; }
    const cd = cooldownInfo(sub);
    if (cd.blocked) { toast(`Cooldown — try again in ${cd.hoursLeft}h`); return; }
    setConfirmDeduct(sub);
  };

  const performDeduct = (sub) => {
    const cooldownKey = deducterRole === "coach" ? viewerId : null;
    dispatch({ type:"DEDUCT_SESSION", subscriptionId: sub.id, memberId: sub.memberId, deductedBy, cooldownKey });
    toast("Session deducted");
  };

  const doReassign = () => {
    if (!newCoachId) { toast("Pick a coach"); return; }
    dispatch({ type:"REASSIGN_COACH", subscriptionId: reassignSub.id, newCoachId });
    toast("Reassigned");
    setReassignSub(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
        <ChipGroup options={["All", "Active", "Expired"]} value={filter} onChange={setFilter} />
        <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search members..." />
      </div>

      {Object.keys(byMember).length === 0 && <Empty>No members in this view</Empty>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {Object.entries(byMember).map(([mid, mSubs]) => {
          const m = state.members.find(x => x.id === mid);
          if (!m) return null;
          return (
            <Card key={mid} className="p-5 sm:p-6" interactive>
              <div className="flex items-start justify-between gap-3 mb-3">
                <button onClick={() => onOpen && onOpen(mid)} className="text-left min-w-0 flex-1">
                  <div className="font-bold text-[14px] hover:text-[#F5F5F5] transition-colors truncate">{m.name}</div>
                  <div className="text-[11px] text-[#9A9A9A] font-mono">{m.phone}</div>
                </button>
                <ChevronRight size={16} className="text-[#3A3A3A] shrink-0 mt-1" />
              </div>
              <div className="space-y-3">
                {mSubs.map(sub => {
                  const status = subStatus(sub);
                  const expiring = isExpiringSoon(sub);
                  const daysLeft = daysBetween(new Date(), sub.endDate);
                  const cd = cooldownInfo(sub);
                  return (
                    <div key={sub.id} className="border-t border-[#262626] pt-3">
                      <div className="flex items-start justify-between gap-3 mb-2 flex-wrap">
                        <div className="min-w-0">
                          <div className="text-[10px] text-[#9A9A9A] uppercase tracking-[0.18em] font-mono">{sub.type}</div>
                          <div className="text-[12px] break-words">{sub.packageName}</div>
                        </div>
                        <StatusBadge status={status} />
                      </div>
                      <div className="flex justify-between text-[11px] font-mono text-[#9A9A9A]">
                        <span>{sub.sessionsRemaining} / {sub.totalSessions} sessions</span>
                        <span>Ends {fmtDate(sub.endDate)}</span>
                      </div>
                      {expiring && (
                        <div className="mt-2"><WarningBanner>
                          {sub.sessionsRemaining <= 3 && `Low: ${sub.sessionsRemaining} sessions`}
                          {sub.sessionsRemaining <= 3 && daysLeft <= 7 && daysLeft > 0 && " · "}
                          {daysLeft <= 7 && daysLeft > 0 && `${daysLeft}d left`}
                        </WarningBanner></div>
                      )}
                      {cd.blocked && (
                        <div className="mt-2 text-[11px] font-mono text-[#7A7A7A] flex items-center gap-2">
                          <Clock size={11} />Cooldown — {cd.hoursLeft}h left
                        </div>
                      )}
                      {(canDeduct(sub) || allowReassign) && status === "active" && (
                        <div className="flex gap-2 mt-3 flex-wrap">
                          {canDeduct(sub) && <Btn variant="primary" size="sm" onClick={() => requestDeduct(sub)} disabled={sub.sessionsRemaining <= 0 || cd.blocked}><Activity size={11} />Deduct</Btn>}
                          {allowReassign && <Btn variant="ghost" size="sm" onClick={() => { setReassignSub(sub); setNewCoachId(""); }}><Edit2 size={11} />Reassign</Btn>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          );
        })}
      </div>

      <ConfirmModal
        open={!!confirmDeduct}
        onClose={() => setConfirmDeduct(null)}
        onConfirm={() => performDeduct(confirmDeduct)}
        title="Confirm Session Deduction"
        message={confirmDeduct ? `Deduct 1 session from ${confirmDeduct.packageName}? After this, ${confirmDeduct.sessionsRemaining - 1} session(s) will remain.` : ""}
        confirmText="Deduct Session"
        danger={false}
      />

      <Modal open={!!reassignSub} onClose={() => setReassignSub(null)} title="Reassign Subscription to Coach" maxWidth="max-w-md">
        <Field label="New Coach" required>
          <Select value={newCoachId} onChange={(e) => setNewCoachId(e.target.value)}>
            <option value="">— Select coach —</option>
            {state.coaches.filter(c => c.id !== reassignSub?.instructorId).map(c => (
              <option key={c.id} value={c.id}>{c.name} — {c.specialization}</option>
            ))}
          </Select>
        </Field>
        <div className="flex justify-end gap-3 mt-6 flex-wrap">
          <Btn variant="ghost" onClick={() => setReassignSub(null)}>Cancel</Btn>
          <Btn variant="primary" onClick={doReassign}>Reassign</Btn>
        </div>
      </Modal>
    </div>
  );
}

// ============================================================================
// PAYMENT DETAIL MODAL — shows full payment info incl. bank transfer image
// ============================================================================
function PaymentDetailModal({ payment, onClose, onPrint }) {
  const { state } = useApp();
  const [lightbox, setLightbox] = useState(false);

  if (!payment) return null;

  const member = state.members.find(m => m.id === payment.memberId);
  const sub = state.subscriptions.find(s => s.id === payment.subscriptionId);
  const coach = state.coaches.find(c => c.id === sub?.instructorId);
  const recordedBy = state.staff.find(s => s.id === payment.recordedBy);
  const verifiedBy = state.staff.find(s => s.id === payment.verifiedBy);
  const inv = invoiceNumber(payment, state.payments);
  const splits = (payment.splits && payment.splits.length) ? payment.splits : [{ method: payment.method, amount: payment.amount }];
  const total = paymentTotal(payment);

  return (
    <>
      <Modal open={!!payment} onClose={onClose} title="Payment Details" maxWidth="max-w-2xl">
        <div className="space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between flex-wrap gap-4 pb-5 border-b border-[#262626]">
            <div>
              <div className="text-[10px] uppercase tracking-[0.25em] text-[#9A9A9A] font-mono mb-1">Invoice</div>
              <div className="text-[18px] font-mono font-bold text-[#F5F5F5]">{inv}</div>
              <div className="text-[11px] font-mono text-[#7A7A7A] mt-1">{fmtDateTime(payment.datetime)}</div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-[0.25em] text-[#9A9A9A] font-mono mb-1">Total Paid</div>
              <div className="text-[24px] font-mono font-bold text-[#F5F5F5]">{fmtMoney(total)}</div>
            </div>
          </div>

          {/* Two-col info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-3">
              <div>
                <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono mb-1">Member</div>
                <div className="text-[14px] font-bold">{member?.name || "—"}</div>
                <div className="text-[11px] font-mono text-[#7A7A7A]">{member?.phone}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono mb-1">Package</div>
                <div className="text-[13px]">{sub?.packageName || "—"}</div>
                <div className="text-[11px] text-[#7A7A7A] font-mono mt-0.5">Type: {payment.type}</div>
              </div>
              {coach && (
                <div>
                  <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono mb-1">Instructor</div>
                  <div className="text-[13px]">{coach.name}</div>
                </div>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono mb-1">Recorded By</div>
                <div className="text-[13px]">{recordedBy?.name || "—"}</div>
                <div className="text-[11px] text-[#7A7A7A] font-mono mt-0.5">Front Desk</div>
              </div>
              {payment.verified && verifiedBy && (
                <div>
                  <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono mb-1 flex items-center gap-1.5"><ShieldCheck size={10} className="text-[#F5F5F5]" />PIN Verified</div>
                  <div className="text-[13px]">{verifiedBy.name}</div>
                  <div className="text-[11px] text-[#7A7A7A] font-mono mt-0.5">{payment.verifiedAt ? fmtDateTime(payment.verifiedAt) : "—"}</div>
                </div>
              )}
            </div>
          </div>

          {/* Payment breakdown */}
          <div className="border-t border-[#262626] pt-5">
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono mb-3">Payment Breakdown</div>
            <div className="space-y-2">
              {splits.map((s, i) => (
                <div key={i} className="flex items-center justify-between bg-[#0A0A0A] border border-[#262626] px-4 py-3">
                  <div className="flex items-center gap-2">
                    {s.method === "Cash" && <Banknote size={14} className="text-[#9A9A9A]" />}
                    {s.method === "Visa" && <CreditCard size={14} className="text-[#9A9A9A]" />}
                    {s.method === "Bank Transfer" && <Receipt size={14} className="text-[#9A9A9A]" />}
                    <span className="text-[13px] font-bold">{s.method}</span>
                  </div>
                  <span className="font-mono text-[#F5F5F5] font-bold">{fmtMoney(s.amount)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Bank transfer receipt */}
          {(splits.some(s => s.method === "Bank Transfer") || payment.bankTransferImage) && (
            <div className="border-t border-[#262626] pt-5">
              <div className="text-[10px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono mb-3 flex items-center gap-2">
                <Receipt size={11} />Bank Transfer Receipt
              </div>
              <BankTransferPreview src={payment.bankTransferImage} onExpand={() => setLightbox(true)} />
            </div>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-3 border-t border-[#262626] flex-wrap">
            <Btn variant="ghost" onClick={onClose}>Close</Btn>
            {onPrint && <Btn variant="primary" onClick={() => { onClose(); onPrint(payment); }}><Printer size={14} />Print Invoice</Btn>}
          </div>
        </div>
      </Modal>
      {lightbox && <ImageLightbox src={payment.bankTransferImage} onClose={() => setLightbox(false)} caption="Bank Transfer Receipt" />}
    </>
  );
}

// ============================================================================
// FRONT DESK FILTERS — Members + Payments tables (used by Front Desk + Accountant)
// ============================================================================
function FilterableMembersList({ onOpen }) {
  const { state } = useApp();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const dSearch = useDebounce(search, 200);

  const list = useMemo(() => {
    return state.members.filter(m => {
      if (dSearch) {
        const q = dSearch.toLowerCase();
        if (!m.name.toLowerCase().includes(q) && !m.phone.includes(dSearch)) return false;
      }
      if (statusFilter !== "All") {
        const subs = state.subscriptions.filter(s => s.memberId === m.id);
        const hasActive = subs.some(s => subStatus(s) === "active");
        if (statusFilter === "Active" && !hasActive) return false;
        if (statusFilter === "Expired" && hasActive) return false;
      }
      return true;
    });
  }, [state.members, state.subscriptions, dSearch, statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
        <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or phone..." />
        <ChipGroup options={["All", "Active", "Expired"]} value={statusFilter} onChange={setStatusFilter} />
      </div>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead className="bg-[#0A0A0A]">
              <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                <th className="px-5 py-3.5">Name</th>
                <th className="px-5 py-3.5">Phone</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Subscriptions</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan={4} className="px-5 py-10 text-center text-[#9A9A9A]">No members</td></tr>}
              {list.map(m => {
                const subs = state.subscriptions.filter(s => s.memberId === m.id);
                const active = subs.filter(s => subStatus(s) === "active").length;
                return (
                  <tr key={m.id} className="border-t border-[#262626] hover:bg-[#0A0A0A] cursor-pointer" onClick={() => onOpen(m.id)}>
                    <td className="px-5 py-3 font-bold text-[13px]">{m.name}</td>
                    <td className="px-5 py-3 font-mono text-[12px]">{m.phone}</td>
                    <td className="px-5 py-3"><StatusBadge status={active > 0 ? "active" : "expired"} /></td>
                    <td className="px-5 py-3 text-right text-[12px] text-[#9A9A9A] font-mono">{active} active / {subs.length} total</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function FilterablePaymentsList({ exportable=false, scope=null, onView=null }) {
  const { state } = useApp();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");
  const [coachFilter, setCoachFilter] = useState("all");
  const [packageFilter, setPackageFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [methodFilter, setMethodFilter] = useState("All");
  const [detailPayment, setDetailPayment] = useState(null);
  const dSearch = useDebounce(search, 200);

  const allPackages = useMemo(() => {
    const set = new Set();
    state.subscriptions.forEach(s => set.add(s.packageName));
    return [...set].sort();
  }, [state.subscriptions]);

  const filtered = useMemo(() => {
    return state.payments.filter(p => {
      if (typeFilter !== "All" && p.type !== typeFilter) return false;
      if (methodFilter !== "All" && paymentMethodLabel(p) !== methodFilter) return false;

      const sub = state.subscriptions.find(s => s.id === p.subscriptionId);
      if (coachFilter !== "all" && sub?.instructorId !== coachFilter) return false;
      if (packageFilter !== "all" && sub?.packageName !== packageFilter) return false;

      if (dateFrom) {
        if (new Date(p.datetime) < new Date(dateFrom)) return false;
      }
      if (dateTo) {
        const t = new Date(dateTo); t.setHours(23,59,59,999);
        if (new Date(p.datetime) > t) return false;
      }
      if (dSearch) {
        const m = state.members.find(x => x.id === p.memberId);
        const q = dSearch.toLowerCase();
        const inv = invoiceNumber(p, state.payments).toLowerCase();
        if (!m?.name.toLowerCase().includes(q) && !m?.phone.includes(dSearch) && !inv.includes(q)) return false;
      }
      if (scope) return scope(p);
      return true;
    }).sort((a,b) => new Date(b.datetime) - new Date(a.datetime));
  }, [state.payments, state.subscriptions, state.members, typeFilter, methodFilter, coachFilter, packageFilter, dateFrom, dateTo, dSearch, scope]);

  const total = filtered.reduce((s,p) => s + paymentTotal(p), 0);

  const exportCsv = () => {
    const rows = filtered.map(p => {
      const m = state.members.find(x => x.id === p.memberId);
      const sub = state.subscriptions.find(s => s.id === p.subscriptionId);
      const coach = state.coaches.find(c => c.id === sub?.instructorId);
      const recordedBy = state.staff.find(s => s.id === p.recordedBy);
      return {
        invoice: invoiceNumber(p, state.payments),
        datetime: fmtDateTime(p.datetime),
        member_name: m?.name || "",
        member_phone: m?.phone || "",
        type: p.type,
        package: sub?.packageName || "",
        coach: coach?.name || "",
        method: paymentMethodLabel(p),
        amount: paymentTotal(p),
        recorded_by: recordedBy?.name || "",
      };
    });
    if (rows.length === 0) return;
    downloadCSV(`la7-payments-${fmtDate(todayISO())}.csv`, rows);
  };

  const clearFilters = () => {
    setSearch(""); setTypeFilter("All"); setCoachFilter("all"); setPackageFilter("all");
    setDateFrom(""); setDateTo(""); setMethodFilter("All");
  };

  return (
    <div className="space-y-5">
      <Card className="p-4 sm:p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice, member, phone..." />
          <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option>All</option><option>PT</option><option>Class</option><option>Nutrition</option>
          </Select>
          <Select value={coachFilter} onChange={(e) => setCoachFilter(e.target.value)}>
            <option value="all">All Coaches</option>
            {state.coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select value={packageFilter} onChange={(e) => setPackageFilter(e.target.value)}>
            <option value="all">All Packages</option>
            {allPackages.map(p => <option key={p} value={p}>{p}</option>)}
          </Select>
          <Select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)}>
            <option>All</option><option>Cash</option><option>Visa</option><option>Bank Transfer</option><option>Split</option>
          </Select>
          <div className="grid grid-cols-2 gap-2">
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} placeholder="From" />
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} placeholder="To" />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 mt-4 pt-4 border-t border-[#262626]">
          <div className="text-[12px] font-mono text-[#9A9A9A]">
            <span className="text-[#F5F5F5] font-bold">{filtered.length}</span> records · Total <span className="text-[#F5F5F5] font-bold">{fmtMoney(total)}</span>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Btn variant="ghost" size="sm" onClick={clearFilters}><X size={11} />Clear Filters</Btn>
            {exportable && <Btn variant="primary" size="sm" onClick={exportCsv}><Download size={12} />Export CSV</Btn>}
          </div>
        </div>
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[760px]">
            <thead className="bg-[#0A0A0A]">
              <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                <th className="px-5 py-3.5">Invoice #</th>
                <th className="px-5 py-3.5">Date / Time</th>
                <th className="px-5 py-3.5">Member</th>
                <th className="px-5 py-3.5">Type</th>
                <th className="px-5 py-3.5">Method</th>
                <th className="px-5 py-3.5">Recorded By</th>
                <th className="px-5 py-3.5 text-right">Amount</th>
                <th className="px-5 py-3.5"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && <tr><td colSpan={8} className="px-5 py-10 text-center text-[#9A9A9A]">No payments match filters</td></tr>}
              {filtered.map(p => {
                const m = state.members.find(x => x.id === p.memberId);
                const recordedBy = state.staff.find(s => s.id === p.recordedBy);
                const hasReceipt = !!p.bankTransferImage;
                return (
                  <tr key={p.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                    <td className="px-5 py-3 font-mono text-[11px] text-[#E5E5E5]">{invoiceNumber(p, state.payments)}</td>
                    <td className="px-5 py-3 font-mono text-[11px]">{fmtDateTime(p.datetime)}</td>
                    <td className="px-5 py-3 font-bold text-[12px]">{m?.name || "?"}</td>
                    <td className="px-5 py-3 text-[12px]">{p.type}</td>
                    <td className="px-5 py-3 text-[12px]">
                      <div className="flex items-center gap-2">
                        <span>{paymentMethodLabel(p)}</span>
                        {hasReceipt && <span title="Bank transfer receipt attached"><Receipt size={11} className="text-[#F5F5F5]" /></span>}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-[12px] text-[#9A9A9A]">{recordedBy?.name || "—"}</td>
                    <td className="px-5 py-3 text-right font-mono text-[#F5F5F5]">{fmtMoney(paymentTotal(p))}</td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-1">
                        <Btn variant="ghost" size="sm" onClick={() => setDetailPayment(p)} title="View details"><Eye size={11} /></Btn>
                        {onView && <Btn variant="ghost" size="sm" onClick={() => onView(p)} title="Print invoice"><Printer size={11} /></Btn>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <PaymentDetailModal payment={detailPayment} onClose={() => setDetailPayment(null)} onPrint={onView} />
    </div>
  );
}

// ============================================================================
// FOUNDER — USER MANAGEMENT (with Front Desk role)
// ============================================================================
// ============================================================================
// PACKAGE MANAGEMENT — Founder only
// ============================================================================
// All roles can SEE packages (during subscription creation), only Founder can EDIT.
// Reducer also enforces this via AuthorizationError on UPDATE_PACKAGE/ADD_PACKAGE/DELETE_PACKAGE.
function PackageManagement() {
  const { state, dispatch, toast, session } = useApp();
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [search, setSearch] = useState("");
  const dSearch = useDebounce(search, 200);
  const isFounder = canEditPackages(session?.role);

  const list = useMemo(() => state.packages.filter(p => {
    if (!dSearch) return true;
    const q = dSearch.toLowerCase();
    return p.name.toLowerCase().includes(q) || p.type.toLowerCase().includes(q);
  }), [state.packages, dSearch]);

  const blank = () => ({ id: "", type: "PT", name: "", sessions: 8, days: 30, price: 1000 });

  const save = () => {
    if (!editing.name.trim()) { toast("Package name required"); return; }
    if (Number(editing.price) <= 0) { toast("Price must be greater than 0"); return; }
    if (Number(editing.sessions) <= 0) { toast("Sessions must be greater than 0"); return; }
    if (Number(editing.days) <= 0) { toast("Days must be greater than 0"); return; }
    const pkg = {
      ...editing,
      sessions: Number(editing.sessions),
      days: Number(editing.days),
      price: Number(editing.price),
    };
    if (editing.id) dispatch({ type:"UPDATE_PACKAGE", pkg });
    else dispatch({ type:"ADD_PACKAGE", pkg: { ...pkg, id: "pkg-" + uid() } });
    toast("Package saved");
    setEditing(null);
  };

  const remove = (id) => {
    dispatch({ type:"DELETE_PACKAGE", id });
    toast("Package removed");
  };

  return (
    <div className="space-y-5">
      {!isFounder && (
        <Card className="p-4 flex items-center gap-3 border-[#F59E0B]/30 bg-[#F59E0B]/5">
          <Lock size={14} className="text-[#F59E0B]" />
          <span className="text-[12px] font-mono text-[#F59E0B]">Read-only — only the Founder can edit package prices.</span>
        </Card>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search packages..." />
        {isFounder && <Btn variant="primary" onClick={() => setEditing(blank())}><Plus size={14} />Add Package</Btn>}
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead className="bg-[#0A0A0A]">
              <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                <th className="px-5 py-3.5">Type</th>
                <th className="px-5 py-3.5">Package Name</th>
                <th className="px-5 py-3.5 text-right">Sessions</th>
                <th className="px-5 py-3.5 text-right">Duration</th>
                <th className="px-5 py-3.5 text-right">Price</th>
                {isFounder && <th className="px-5 py-3.5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan={isFounder ? 6 : 5} className="px-5 py-10 text-center text-[#9A9A9A]">No packages</td></tr>}
              {list.map(p => (
                <tr key={p.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                  <td className="px-5 py-3 text-[12px] uppercase tracking-wider font-bold">{p.type}</td>
                  <td className="px-5 py-3 text-[13px]">{p.name}</td>
                  <td className="px-5 py-3 text-right font-mono text-[12px]">{p.sessions}</td>
                  <td className="px-5 py-3 text-right font-mono text-[12px] text-[#9A9A9A]">{p.days}d</td>
                  <td className="px-5 py-3 text-right font-mono text-[#F5F5F5] font-bold">{fmtMoney(p.price)}</td>
                  {isFounder && (
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-2">
                        <Btn variant="ghost" size="sm" onClick={() => setEditing({ ...p })}><Edit2 size={11} /></Btn>
                        <Btn variant="danger" size="sm" onClick={() => setConfirm(p)}><Trash2 size={11} /></Btn>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? "Edit Package" : "Add Package"} maxWidth="max-w-lg">
        {editing && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Type" required>
                <Select value={editing.type} onChange={(e) => setEditing({ ...editing, type: e.target.value })}>
                  <option value="PT">PT</option>
                  <option value="Class">Class</option>
                  <option value="Nutrition">Nutrition</option>
                </Select>
              </Field>
              <Field label="Name" required>
                <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. PT Premium (24 sessions)" />
              </Field>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Sessions" required>
                <Input type="number" value={editing.sessions} onChange={(e) => setEditing({ ...editing, sessions: e.target.value })} min={1} />
              </Field>
              <Field label="Duration (days)" required>
                <Input type="number" value={editing.days} onChange={(e) => setEditing({ ...editing, days: e.target.value })} min={1} />
              </Field>
              <Field label="Price (EGP)" required>
                <Input type="number" value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} min={0} />
              </Field>
            </div>
            <div className="flex justify-end gap-3 pt-2 flex-wrap">
              <Btn variant="ghost" onClick={() => setEditing(null)}>Cancel</Btn>
              <Btn variant="primary" onClick={save}><Check size={12} />Save</Btn>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal open={!!confirm} onClose={() => setConfirm(null)} onConfirm={() => remove(confirm.id)}
        title="Remove Package" message={`Remove "${confirm?.name}"? Existing subscriptions are unaffected.`} />
    </div>
  );
}

// ============================================================================
// FOUNDER — USER MANAGEMENT (with Front Desk role)
// ============================================================================
function UserManagement() {
  const { state, dispatch, toast } = useApp();
  const [tab, setTab] = useState("Coaches");
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [search, setSearch] = useState("");
  const dSearch = useDebounce(search, 200);

  const blank = (kind) => kind === "Coaches"
    ? { id: "", name: "", specialization: "", phone: "", email: "" }
    : { id: "", name: "", role: "front_desk", phone: "", email: "", paymentPin: "0000" };

  const save = () => {
    if (!editing.name.trim()) { toast("Name required"); return; }
    if (tab === "Coaches") {
      if (editing.id) dispatch({ type:"UPDATE_COACH", coach: editing });
      else dispatch({ type:"ADD_COACH", coach: { ...editing, id: "c" + uid() } });
    } else {
      if (editing.id) dispatch({ type:"UPDATE_STAFF", staff: editing });
      else dispatch({ type:"ADD_STAFF", staff: { ...editing, id: editing.role[0] + uid() } });
    }
    toast("Saved");
    setEditing(null);
  };

  const remove = (id) => {
    if (tab === "Coaches") dispatch({ type:"DELETE_COACH", id });
    else dispatch({ type:"DELETE_STAFF", id });
    toast("Removed");
  };

  const list = (tab === "Coaches" ? state.coaches : state.staff).filter(item => {
    if (!dSearch) return true;
    const q = dSearch.toLowerCase();
    return item.name.toLowerCase().includes(q) || item.email?.toLowerCase().includes(q) || item.phone?.includes(dSearch);
  });

  const roleLabels = {
    front_desk: "Front Desk",
    coaches_manager: "Coaches Manager",
    classes_manager: "Classes Manager",
    general_manager: "General Manager",
    accountant: "Accountant",
    founder: "Founder",
  };

  return (
    <div className="space-y-5">
      <Tabs tabs={["Coaches", "Staff & Managers"]} active={tab} onChange={setTab} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search users..." />
        <Btn variant="primary" onClick={() => setEditing(blank(tab))}><Plus size={14} />Add {tab === "Coaches" ? "Coach" : "User"}</Btn>
      </div>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead className="bg-[#0A0A0A]">
              <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                <th className="px-5 py-3.5">Name</th>
                <th className="px-5 py-3.5">{tab === "Coaches" ? "Specialization" : "Role"}</th>
                <th className="px-5 py-3.5">Phone</th>
                <th className="px-5 py-3.5">Email</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-[#9A9A9A]">No users</td></tr>}
              {list.map(item => (
                <tr key={item.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                  <td className="px-5 py-3 font-bold text-[13px]">{item.name}</td>
                  <td className="px-5 py-3 text-[12px] text-[#9A9A9A]">{tab === "Coaches" ? item.specialization : (roleLabels[item.role] || item.role)}</td>
                  <td className="px-5 py-3 font-mono text-[11px]">{item.phone}</td>
                  <td className="px-5 py-3 font-mono text-[11px]">{item.email}</td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex gap-2">
                      <Btn variant="ghost" size="sm" onClick={() => setEditing({ ...item })}><Edit2 size={11} /></Btn>
                      <Btn variant="danger" size="sm" onClick={() => setConfirm({ id: item.id, name: item.name })}><Trash2 size={11} /></Btn>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? "Edit" : "Add New"} maxWidth="max-w-lg">
        {editing && (
          <div className="space-y-4">
            <Field label="Name" required><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            {tab === "Coaches" ? (
              <Field label="Specialization"><Input value={editing.specialization} onChange={(e) => setEditing({ ...editing, specialization: e.target.value })} /></Field>
            ) : (
              <Field label="Role" required>
                <Select value={editing.role} onChange={(e) => setEditing({ ...editing, role: e.target.value })}>
                  <option value="front_desk">Front Desk</option>
                  <option value="coaches_manager">Coaches Manager</option>
                  <option value="classes_manager">Classes Manager</option>
                  <option value="general_manager">General Manager</option>
                  <option value="accountant">Accountant</option>
                  <option value="founder">Founder</option>
                </Select>
              </Field>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Phone"><Input value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} /></Field>
              <Field label="Email"><Input value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></Field>
            </div>
            {tab !== "Coaches" && editing.role === "front_desk" && (
              <Field label="Payment PIN (4 digits)" hint="Used to confirm subscription payments. Default 0000.">
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={editing.paymentPin || ""}
                  onChange={(e) => setEditing({ ...editing, paymentPin: e.target.value.replace(/[^0-9]/g, "").slice(0,4) })}
                  placeholder="0000"
                />
              </Field>
            )}
            <div className="flex justify-end gap-3 pt-2 flex-wrap">
              <Btn variant="ghost" onClick={() => setEditing(null)}>Cancel</Btn>
              <Btn variant="primary" onClick={save}><Check size={12} />Save</Btn>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal open={!!confirm} onClose={() => setConfirm(null)} onConfirm={() => remove(confirm.id)}
        title="Confirm Removal" message={`Remove ${confirm?.name}? This cannot be undone.`} />
    </div>
  );
}

// ============================================================================
// FOUNDER — MEMBER MANAGEMENT
// ============================================================================
function MemberManagement({ onOpen }) {
  const { state, dispatch, toast } = useApp();
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const dSearch = useDebounce(search, 200);

  const list = useMemo(() => state.members.filter(m => {
    if (dSearch) {
      const q = dSearch.toLowerCase();
      if (!m.name.toLowerCase().includes(q) && !m.phone.includes(dSearch)) return false;
    }
    if (statusFilter !== "All") {
      const subs = state.subscriptions.filter(s => s.memberId === m.id);
      const hasActive = subs.some(s => subStatus(s) === "active");
      if (statusFilter === "Active" && !hasActive) return false;
      if (statusFilter === "Expired" && hasActive) return false;
    }
    return true;
  }), [state.members, state.subscriptions, dSearch, statusFilter]);

  const save = () => {
    if (!editing.name.trim() || !editing.phone.trim()) { toast("Name and phone required"); return; }
    if (editing.id) dispatch({ type:"UPDATE_MEMBER", member: editing });
    else dispatch({ type:"ADD_MEMBER", member: { ...editing, id: "m" + uid() } });
    toast("Saved");
    setEditing(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row gap-3 flex-1">
          <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search members..." />
          <ChipGroup options={["All", "Active", "Expired"]} value={statusFilter} onChange={setStatusFilter} />
        </div>
        <Btn variant="primary" onClick={() => setEditing({ id: "", name: "", phone: "" })}><Plus size={14} />Add Member</Btn>
      </div>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead className="bg-[#0A0A0A]">
              <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                <th className="px-5 py-3.5">Name</th>
                <th className="px-5 py-3.5">Phone</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5">Subscriptions</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-[#9A9A9A]">No members</td></tr>}
              {list.map(m => {
                const subs = state.subscriptions.filter(s => s.memberId === m.id);
                const active = subs.filter(s => subStatus(s) === "active").length;
                return (
                  <tr key={m.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                    <td className="px-5 py-3 font-bold text-[13px]">
                      <button onClick={() => onOpen(m.id)} className="hover:text-[#F5F5F5] transition-colors">{m.name}</button>
                    </td>
                    <td className="px-5 py-3 font-mono text-[12px]">{m.phone}</td>
                    <td className="px-5 py-3"><StatusBadge status={active > 0 ? "active" : "expired"} /></td>
                    <td className="px-5 py-3 text-[12px] text-[#9A9A9A] font-mono">{active} active / {subs.length} total</td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-2">
                        <Btn variant="ghost" size="sm" onClick={() => onOpen(m.id)}><Eye size={11} /></Btn>
                        <Btn variant="ghost" size="sm" onClick={() => setEditing({ ...m })}><Edit2 size={11} /></Btn>
                        <Btn variant="danger" size="sm" onClick={() => setConfirm(m)}><Trash2 size={11} /></Btn>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? "Edit Member" : "Add Member"} maxWidth="max-w-md">
        {editing && (
          <div className="space-y-4">
            <Field label="Name" required><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="Phone" required><Input value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} /></Field>
            <div className="flex justify-end gap-3 pt-2 flex-wrap">
              <Btn variant="ghost" onClick={() => setEditing(null)}>Cancel</Btn>
              <Btn variant="primary" onClick={save}><Check size={12} />Save</Btn>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal open={!!confirm} onClose={() => setConfirm(null)}
        onConfirm={() => { dispatch({ type:"DELETE_MEMBER", id: confirm.id }); toast("Member removed"); }}
        title="Delete Member" message={`Permanently delete ${confirm?.name}? This removes all subscriptions, payments, and attendance.`} />
    </div>
  );
}

// ============================================================================
// FOUNDER — SUBSCRIPTION MANAGEMENT
// ============================================================================
function SubscriptionManagement() {
  const { state, dispatch, toast } = useApp();
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [search, setSearch] = useState("");
  const dSearch = useDebounce(search, 200);

  const list = useMemo(() => state.subscriptions.filter(s => {
    if (!dSearch) return true;
    const m = state.members.find(x => x.id === s.memberId);
    const q = dSearch.toLowerCase();
    return m?.name.toLowerCase().includes(q) || s.packageName.toLowerCase().includes(q);
  }).sort((a,b) => new Date(b.startDate) - new Date(a.startDate)), [state.subscriptions, state.members, dSearch]);

  const save = () => {
    dispatch({ type:"UPDATE_SUBSCRIPTION", subscription: editing });
    toast("Subscription updated");
    setEditing(null);
  };

  return (
    <div className="space-y-5">
      <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by member or package..." />
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[800px]">
            <thead className="bg-[#0A0A0A]">
              <tr className="text-left text-[10px] sm:text-[11px] uppercase tracking-[0.2em] text-[#9A9A9A] font-mono">
                <th className="px-5 py-3.5">Member</th>
                <th className="px-5 py-3.5">Type</th>
                <th className="px-5 py-3.5">Package</th>
                <th className="px-5 py-3.5">Coach</th>
                <th className="px-5 py-3.5">Sessions</th>
                <th className="px-5 py-3.5">Ends</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map(s => {
                const m = state.members.find(x => x.id === s.memberId);
                const c = state.coaches.find(x => x.id === s.instructorId);
                const status = subStatus(s);
                return (
                  <tr key={s.id} className="border-t border-[#262626] hover:bg-[#0A0A0A]">
                    <td className="px-5 py-3 font-bold text-[13px]">{m?.name || "?"}</td>
                    <td className="px-5 py-3 text-[12px] uppercase tracking-wider">{s.type}</td>
                    <td className="px-5 py-3 text-[12px] text-[#9A9A9A]">{s.packageName}</td>
                    <td className="px-5 py-3 text-[12px]">{c?.name || "?"}</td>
                    <td className="px-5 py-3 font-mono text-[11px]">{s.sessionsRemaining} / {s.totalSessions}</td>
                    <td className="px-5 py-3 font-mono text-[11px]">{fmtDate(s.endDate)}</td>
                    <td className="px-5 py-3"><StatusBadge status={status} /></td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-2">
                        <Btn variant="ghost" size="sm" onClick={() => setEditing({ ...s })}><Edit2 size={11} /></Btn>
                        <Btn variant="danger" size="sm" onClick={() => setConfirm(s)}><Trash2 size={11} /></Btn>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title="Edit Subscription" maxWidth="max-w-lg">
        {editing && (
          <div className="space-y-4">
            <Field label="Package Name"><Input value={editing.packageName} onChange={(e) => setEditing({ ...editing, packageName: e.target.value })} /></Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Sessions Remaining"><Input type="number" value={editing.sessionsRemaining} onChange={(e) => setEditing({ ...editing, sessionsRemaining: Number(e.target.value) })} /></Field>
              <Field label="Total Sessions"><Input type="number" value={editing.totalSessions} onChange={(e) => setEditing({ ...editing, totalSessions: Number(e.target.value) })} /></Field>
            </div>
            <Field label="End Date"><Input type="date" value={fmtDate(editing.endDate)} onChange={(e) => setEditing({ ...editing, endDate: new Date(e.target.value).toISOString() })} /></Field>
            <Field label="Coach">
              <Select value={editing.instructorId} onChange={(e) => setEditing({ ...editing, instructorId: e.target.value })}>
                {state.coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <div className="flex justify-end gap-3 pt-2 flex-wrap">
              <Btn variant="ghost" onClick={() => setEditing(null)}>Cancel</Btn>
              <Btn variant="primary" onClick={save}><Check size={12} />Save</Btn>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal open={!!confirm} onClose={() => setConfirm(null)}
        onConfirm={() => { dispatch({ type:"DELETE_SUBSCRIPTION", id: confirm.id }); toast("Subscription voided"); }}
        title="Void Subscription" message="Void this subscription? This action is permanent." />
    </div>
  );
}

// ============================================================================
// ROLE INTERFACES
// ============================================================================

// FRONT DESK
function FrontDeskInterface({ user, onLogout }) {
  const [active, setActive] = useState("Dashboard");
  const [view, setView] = useState("Main");
  const [memberId, setMemberId] = useState(null);
  const [showAddSub, setShowAddSub] = useState(false);
  const [printPay, setPrintPay] = useState(null);
  const { state } = useApp();

  const openMember = (id) => { setMemberId(id); setView("Member"); };

  if (printPay) {
    const m = state.members.find(x => x.id === printPay.memberId);
    const sub = state.subscriptions.find(s => s.id === printPay.subscriptionId);
    const coach = state.coaches.find(c => c.id === sub?.instructorId);
    const recordedBy = state.staff.find(s => s.id === printPay.recordedBy);
    return <Shell user={user} role="front_desk" onLogout={onLogout} nav={[]} active="" onNav={() => {}}>
      <InvoicePrint payment={printPay} member={m} subscription={sub} coach={coach} recordedBy={recordedBy} allPayments={state.payments} onClose={() => setPrintPay(null)} />
    </Shell>;
  }

  if (view === "Member") {
    return <Shell user={user} role="front_desk" onLogout={onLogout} nav={[]} active="" onNav={() => {}}>
      <MemberProfile memberId={memberId} onBack={() => setView("Main")} allowDeduct deductedBy={user.id} deducterRole="front_desk" allowAddSubscription viewerId={user.id} requirePin />
    </Shell>;
  }

  return (
    <Shell user={user} role="front_desk" onLogout={onLogout}
      nav={["Dashboard", "Members", "Payments", "Revenue"]} active={active} onNav={(t) => { setActive(t); setView("Main"); }}>
      {active === "Dashboard" && (
        <div className="space-y-7">
          <SectionHeader title="Front Desk" sublabel="New subscriptions & member check-in"
            action={<Btn variant="primary" onClick={() => setShowAddSub(true)}><UserPlus size={14} />New Subscription</Btn>} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <CheckInPanel deductedBy={user.id} />
            <Card className="p-5 sm:p-7">
              <h3 className="text-[13px] font-bold uppercase tracking-[0.2em] mb-5 flex items-center gap-2">
                <Search size={14} className="text-[#E5E5E5]" />Quick Member Lookup
              </h3>
              <MemberQuickList onOpen={openMember} />
            </Card>
          </div>
        </div>
      )}
      {active === "Members" && (
        <div className="space-y-6">
          <SectionHeader title="Members" sublabel="Browse, search & filter all members" />
          <FilterableMembersList onOpen={openMember} />
        </div>
      )}
      {active === "Payments" && (
        <div className="space-y-6">
          <SectionHeader title="Payments" sublabel="All recorded payments with full filters" />
          <FilterablePaymentsList exportable onView={setPrintPay} />
        </div>
      )}
      {active === "Revenue" && <RevenueDashboard />}

      <Modal open={showAddSub} onClose={() => setShowAddSub(false)} title="New Subscription">
        <AddSubscriptionForm onClose={() => setShowAddSub(false)} recordedBy={user.id} requirePin />
      </Modal>
    </Shell>
  );
}

function MemberQuickList({ onOpen }) {
  const { state } = useApp();
  const [search, setSearch] = useState("");
  const dSearch = useDebounce(search, 200);
  const list = state.members.filter(m => !dSearch || m.name.toLowerCase().includes(dSearch.toLowerCase()) || m.phone.includes(dSearch)).slice(0, 8);
  return (
    <div>
      <SearchBar value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or phone..." />
      <div className="mt-3 divide-y divide-[#262626]">
        {list.map(m => (
          <button key={m.id} onClick={() => onOpen(m.id)} className="w-full text-left px-2 py-3 hover:bg-[#1F1F1F] transition-colors flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-[13px] truncate">{m.name}</div>
              <div className="text-[11px] text-[#9A9A9A] font-mono">{m.phone}</div>
            </div>
            <ChevronRight size={14} className="text-[#3A3A3A] shrink-0" />
          </button>
        ))}
        {list.length === 0 && <div className="text-[12px] text-[#9A9A9A] py-5 text-center font-mono">No members</div>}
      </div>
    </div>
  );
}

// GENERAL MANAGER — revenue only
function GeneralManagerInterface({ user, onLogout }) {
  return (
    <Shell user={user} role="general_manager" onLogout={onLogout} nav={[]} active="" onNav={() => {}}>
      <RevenueDashboard />
    </Shell>
  );
}

// COACHES MANAGER
function CoachesManagerInterface({ user, onLogout }) {
  const { state } = useApp();
  const [active, setActive] = useState("Revenue");
  const [view, setView] = useState("List");
  const [memberId, setMemberId] = useState(null);
  const [coachFilter, setCoachFilter] = useState("all");

  const renderCoachView = () => {
    if (view === "Member") {
      return <MemberProfile memberId={memberId} onBack={() => setView("List")} allowDeduct deductedBy={user.id} deducterRole="coaches_manager" hideNutrition viewerId={user.id} />;
    }
    const coaches = coachFilter === "all" ? state.coaches : state.coaches.filter(c => c.id === coachFilter);
    return (
      <div className="space-y-7">
        <SectionHeader title="Coach Members" sublabel="View & manage all coach subscriptions"
          action={
            <Select value={coachFilter} onChange={(e) => setCoachFilter(e.target.value)} className="max-w-xs">
              <option value="all">All Coaches</option>
              {state.coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          } />
        {coaches.map(c => (
          <div key={c.id} className="space-y-4">
            <div className="flex items-center gap-3 pt-3 pb-2 border-b border-[#262626]">
              <div className="w-1 h-5 bg-[#F5F5F5]" />
              <h3 className="text-[16px] sm:text-[18px] font-black uppercase tracking-[0.1em]">{c.name}</h3>
              <span className="text-[11px] sm:text-[12px] text-[#9A9A9A] font-mono">— {c.specialization}</span>
            </div>
            <CoachMembersView coachId={c.id} onOpen={(id) => { setMemberId(id); setView("Member"); }}
              allowDeduct deductedBy={user.id} deducterRole="coaches_manager" allowReassign />
          </div>
        ))}
      </div>
    );
  };

  return (
    <Shell user={user} role="coaches_manager" onLogout={onLogout} nav={["Revenue", "Coaches"]} active={active} onNav={(t) => { setActive(t); setView("List"); }}>
      {active === "Revenue" && <RevenueDashboard perCoach hideNutrition />}
      {active === "Coaches" && renderCoachView()}
    </Shell>
  );
}

// CLASSES MANAGER (NEW ROLE)
function ClassesManagerInterface({ user, onLogout }) {
  return (
    <Shell user={user} role="classes_manager" onLogout={onLogout} nav={[]} active="" onNav={() => {}}>
      <RevenueDashboard classOnly title="Classes Revenue" subtitle="Class income overview & per-instructor breakdown" />
    </Shell>
  );
}

// COACH — own income only
function CoachInterface({ user, onLogout }) {
  const [active, setActive] = useState("My Members");
  const [view, setView] = useState("List");
  const [memberId, setMemberId] = useState(null);

  return (
    <Shell user={user} role="coach" onLogout={onLogout} nav={["My Members", "My Income"]} active={active} onNav={(t) => { setActive(t); setView("List"); }}>
      {view === "Member" ? (
        <MemberProfile memberId={memberId} onBack={() => setView("List")} allowDeduct deductedBy={user.id} deducterRole="coach" hideNutrition viewerId={user.id} />
      ) : (
        <>
          {active === "My Members" && (
            <div className="space-y-7">
              <SectionHeader title="My Members" sublabel="Manage your assigned subscriptions · Cooldown: 1 deduction / 12h" />
              <CoachMembersView coachId={user.id} onOpen={(id) => { setMemberId(id); setView("Member"); }} allowDeduct deductedBy={user.id} deducterRole="coach" viewerId={user.id} />
            </div>
          )}
          {active === "My Income" && <RevenueDashboard coachId={user.id} hideNutrition title="My Income" subtitle="Income from PT subscriptions you instruct" />}
        </>
      )}
    </Shell>
  );
}

// ACCOUNTANT (NEW ROLE)
function AccountantInterface({ user, onLogout }) {
  const [active, setActive] = useState("Payments");
  const [printPay, setPrintPay] = useState(null);
  const { state } = useApp();

  if (printPay) {
    const m = state.members.find(x => x.id === printPay.memberId);
    const sub = state.subscriptions.find(s => s.id === printPay.subscriptionId);
    const coach = state.coaches.find(c => c.id === sub?.instructorId);
    const recordedBy = state.staff.find(s => s.id === printPay.recordedBy);
    return <Shell user={user} role="accountant" onLogout={onLogout} nav={[]} active="" onNav={() => {}}>
      <InvoicePrint payment={printPay} member={m} subscription={sub} coach={coach} recordedBy={recordedBy} allPayments={state.payments} onClose={() => setPrintPay(null)} />
    </Shell>;
  }

  return (
    <Shell user={user} role="accountant" onLogout={onLogout} nav={["Payments", "Invoices", "Revenue"]} active={active} onNav={setActive}>
      {active === "Payments" && (
        <div className="space-y-6">
          <SectionHeader title="Payments Ledger" sublabel="All payments with full filters & CSV export" />
          <FilterablePaymentsList exportable onView={setPrintPay} />
        </div>
      )}
      {active === "Invoices" && (
        <div className="space-y-6">
          <SectionHeader title="Invoices" sublabel="Browse, view & print any invoice" />
          <FilterablePaymentsList exportable onView={setPrintPay} />
        </div>
      )}
      {active === "Revenue" && <RevenueDashboard perCoach />}
    </Shell>
  );
}

// FOUNDER
function FounderInterface({ user, onLogout }) {
  const [active, setActive] = useState("Revenue");
  const [view, setView] = useState("Main");
  const [memberId, setMemberId] = useState(null);
  const [coachFilter, setCoachFilter] = useState("all");
  const [printPay, setPrintPay] = useState(null);
  const { state } = useApp();

  const openMember = (id) => { setMemberId(id); setView("Member"); };

  if (printPay) {
    const m = state.members.find(x => x.id === printPay.memberId);
    const sub = state.subscriptions.find(s => s.id === printPay.subscriptionId);
    const coach = state.coaches.find(c => c.id === sub?.instructorId);
    const recordedBy = state.staff.find(s => s.id === printPay.recordedBy);
    return <Shell user={user} role="founder" onLogout={onLogout} nav={[]} active="" onNav={() => {}}>
      <InvoicePrint payment={printPay} member={m} subscription={sub} coach={coach} recordedBy={recordedBy} allPayments={state.payments} onClose={() => setPrintPay(null)} />
    </Shell>;
  }

  const renderCoachesTab = () => {
    if (view === "Member") return <MemberProfile memberId={memberId} onBack={() => setView("Main")} allowDeduct deductedBy={user.id} deducterRole="founder" allowAddSubscription viewerId={user.id} />;
    const coaches = coachFilter === "all" ? state.coaches : state.coaches.filter(c => c.id === coachFilter);
    return (
      <div className="space-y-7">
        <SectionHeader title="All Coach Views"
          action={
            <Select value={coachFilter} onChange={(e) => setCoachFilter(e.target.value)} className="max-w-xs">
              <option value="all">All Coaches</option>
              {state.coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          } />
        {coaches.map(c => (
          <div key={c.id} className="space-y-4">
            <div className="flex items-center gap-3 pt-3 pb-2 border-b border-[#262626]">
              <div className="w-1 h-5 bg-[#F5F5F5]" />
              <h3 className="text-[16px] sm:text-[18px] font-black uppercase tracking-[0.1em]">{c.name}</h3>
              <span className="text-[11px] sm:text-[12px] text-[#9A9A9A] font-mono">— {c.specialization}</span>
            </div>
            <CoachMembersView coachId={c.id} onOpen={openMember} allowDeduct deductedBy={user.id} deducterRole="founder" allowReassign />
          </div>
        ))}
      </div>
    );
  };

  return (
    <Shell user={user} role="founder" onLogout={onLogout}
      nav={["Revenue", "Members", "Subscriptions", "Payments", "Coach Views", "Packages", "User Mgmt"]}
      active={active} onNav={(t) => { setActive(t); setView("Main"); }}>
      {view === "Member" && active !== "Coach Views" ? (
        <MemberProfile memberId={memberId} onBack={() => setView("Main")} allowDeduct deductedBy={user.id} deducterRole="founder" allowAddSubscription viewerId={user.id} />
      ) : (
        <>
          {active === "Revenue" && <RevenueDashboard perCoach perStaff />}
          {active === "Members" && <MemberManagement onOpen={openMember} />}
          {active === "Subscriptions" && <SubscriptionManagement />}
          {active === "Payments" && (
            <div className="space-y-6">
              <SectionHeader title="Payment Records" sublabel="All payments · filterable & exportable" />
              <FilterablePaymentsList exportable onView={setPrintPay} />
            </div>
          )}
          {active === "Coach Views" && renderCoachesTab()}
          {active === "Packages" && (
            <div className="space-y-6">
              <SectionHeader title="Packages & Pricing" sublabel="Manage all package types, sessions, durations & prices" />
              <PackageManagement />
            </div>
          )}
          {active === "User Mgmt" && <UserManagement />}
        </>
      )}
    </Shell>
  );
}

// ============================================================================
// ROOT APP
// ============================================================================
function App() {
  const [state, rawDispatch] = useReducer(reducer, initialState);
  const [session, setSession] = useState(null);
  const [toastMsg, setToastMsg] = useState("");
  const toastTimer = useRef(null);

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(""), 2800);
  }, []);

  // Wrapped dispatch — auto-injects actorRole, catches authorization errors.
  // Mirrors how a backend middleware would attach the requesting user's role.
  const dispatch = useCallback((action) => {
    try {
      rawDispatch({ ...action, actorRole: action.actorRole ?? session?.role });
    } catch (err) {
      if (err instanceof AuthorizationError) {
        toast("Unauthorized — your role does not permit this action");
        console.warn(err.message);
        return;
      }
      throw err;
    }
  }, [session, toast]);

  const ctx = useMemo(() => ({ state, dispatch, toast, session }), [state, dispatch, toast, session]);

  return (
    <AppCtx.Provider value={ctx}>
      <div>
        <style>{`
          @import url('https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600;700&display=swap');
          html, body, #root { background: #0A0A0A; color: #F0F0F0; margin: 0; }
          body { font-size: 16px; }
          * { font-family: 'Barlow Condensed', system-ui, sans-serif; box-sizing: border-box; }
          .font-mono, input, select, textarea { font-family: 'JetBrains Mono', ui-monospace, monospace !important; }
          input::-webkit-calendar-picker-indicator { filter: invert(0.7); cursor: pointer; }
          ::-webkit-scrollbar { width: 8px; height: 8px; }
          ::-webkit-scrollbar-track { background: #0A0A0A; }
          ::-webkit-scrollbar-thumb { background: #2A2A2A; }
          ::-webkit-scrollbar-thumb:hover { background: #4A4A4A; }
          .no-scrollbar::-webkit-scrollbar { display: none; }
          .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }

          /* Animations */
          @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
          @keyframes slideUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
          @keyframes scaleIn { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: scale(1); } }
          @keyframes shake {
            0%, 100% { transform: translateX(0); }
            20% { transform: translateX(-8px); }
            40% { transform: translateX(8px); }
            60% { transform: translateX(-6px); }
            80% { transform: translateX(6px); }
          }
          .animate-fade-in { animation: fadeIn 0.4s ease-out; }
          .animate-slide-up { animation: slideUp 0.35s ease-out; }
          .animate-scale-in { animation: scaleIn 0.25s ease-out; }
          .animate-shake { animation: shake 0.4s ease-in-out; }

          *:focus-visible { outline: 1px solid #E5E5E5; outline-offset: 2px; }
          tbody tr { transition: background-color 0.15s ease-out; }
          select { appearance: none; -webkit-appearance: none; background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%239A9A9A' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 12px center; padding-right: 36px !important; }

          /* PRINT — invoice clean print */
          @media print {
            html, body { background: white !important; color: black !important; }
            body * { visibility: hidden; }
            .print-area, .print-area * { visibility: visible; }
            .print-area { position: absolute; left: 0; top: 0; width: 100%; }
            .print\\:hidden { display: none !important; }
            .print\\:block { display: block !important; }
            .print\\:shadow-none { box-shadow: none !important; }
            .invoice-sheet { box-shadow: none !important; max-width: 210mm !important; }
            @page { margin: 0; size: A4; }
          }
          .hidden { display: none; }

          /* Color fallbacks for arbitrary values */
          .bg-\\[\\#0A0A0A\\] { background-color: #0A0A0A; }
          .bg-\\[\\#0F0F0F\\] { background-color: #0F0F0F; }
          .bg-\\[\\#141414\\] { background-color: #141414; }
          .bg-\\[\\#181818\\] { background-color: #181818; }
          .bg-\\[\\#1A1A1A\\] { background-color: #1A1A1A; }
          .bg-\\[\\#1F1F1F\\] { background-color: #1F1F1F; }
          .bg-\\[\\#262626\\] { background-color: #262626; }
          .bg-\\[\\#2A2A2A\\] { background-color: #2A2A2A; }
          .bg-\\[\\#3A3A3A\\] { background-color: #3A3A3A; }
          .bg-\\[\\#3F1515\\] { background-color: #3F1515; }
          .bg-\\[\\#7F1D1D\\] { background-color: #7F1D1D; }
          .bg-\\[\\#E5E5E5\\] { background-color: #E5E5E5; }
          .bg-\\[\\#F5F5F5\\] { background-color: #F5F5F5; }
          .bg-\\[\\#0A0A0A\\]\\/95 { background-color: rgba(10, 10, 10, 0.95); }
          .bg-\\[\\#F59E0B\\]\\/10 { background-color: rgba(245, 158, 11, 0.1); }
          .hover\\:bg-red-950\\/40:hover { background-color: rgba(69, 10, 10, 0.4); }

          .text-\\[\\#262626\\] { color: #262626; }
          .text-\\[\\#2A2A2A\\] { color: #2A2A2A; }
          .text-\\[\\#3A3A3A\\] { color: #3A3A3A; }
          .text-\\[\\#5A5A5A\\] { color: #5A5A5A; }
          .text-\\[\\#7A7A7A\\] { color: #7A7A7A; }
          .text-\\[\\#9A9A9A\\] { color: #9A9A9A; }
          .text-\\[\\#C0C0C0\\] { color: #C0C0C0; }
          .text-\\[\\#E5E5E5\\] { color: #E5E5E5; }
          .text-\\[\\#F0F0F0\\] { color: #F0F0F0; }
          .text-\\[\\#F5F5F5\\] { color: #F5F5F5; }
          .text-\\[\\#FCA5A5\\] { color: #FCA5A5; }
          .text-\\[\\#F59E0B\\] { color: #F59E0B; }

          .border-\\[\\#262626\\] { border-color: #262626; }
          .border-\\[\\#2A2A2A\\] { border-color: #2A2A2A; }
          .border-\\[\\#3A3A3A\\] { border-color: #3A3A3A; }
          .border-\\[\\#5A5A5A\\] { border-color: #5A5A5A; }
          .border-\\[\\#7F1D1D\\] { border-color: #7F1D1D; }
          .border-\\[\\#E5E5E5\\] { border-color: #E5E5E5; }
          .border-\\[\\#F5F5F5\\] { border-color: #F5F5F5; }
          .border-\\[\\#F59E0B\\]\\/30 { border-color: rgba(245, 158, 11, 0.3); }
          .border-red-900\\/60 { border-color: rgba(127, 29, 29, 0.6); }

          .hover\\:bg-\\[\\#0A0A0A\\]:hover { background-color: #0A0A0A; }
          .hover\\:bg-\\[\\#181818\\]:hover { background-color: #181818; }
          .hover\\:bg-\\[\\#1A1A1A\\]:hover { background-color: #1A1A1A; }
          .hover\\:bg-\\[\\#1F1F1F\\]:hover { background-color: #1F1F1F; }
          .hover\\:bg-\\[\\#2A2A2A\\]:hover { background-color: #2A2A2A; }
          .hover\\:bg-\\[\\#3A3A3A\\]:hover { background-color: #3A3A3A; }
          .hover\\:text-\\[\\#E5E5E5\\]:hover { color: #E5E5E5; }
          .hover\\:text-\\[\\#F0F0F0\\]:hover { color: #F0F0F0; }
          .hover\\:text-\\[\\#F5F5F5\\]:hover { color: #F5F5F5; }
          .hover\\:border-\\[\\#3A3A3A\\]:hover { border-color: #3A3A3A; }
          .hover\\:border-\\[\\#5A5A5A\\]:hover { border-color: #5A5A5A; }
          .hover\\:border-\\[\\#E5E5E5\\]:hover { border-color: #E5E5E5; }
          .focus\\:bg-\\[\\#0F0F0F\\]:focus { background-color: #0F0F0F; }
          .focus\\:border-\\[\\#E5E5E5\\]:focus { border-color: #E5E5E5; }
          .placeholder\\:text-\\[\\#3A3A3A\\]::placeholder { color: #3A3A3A; }
          .file\\:bg-\\[\\#2A2A2A\\]::file-selector-button { background-color: #2A2A2A; }
          .file\\:text-\\[\\#F0F0F0\\]::file-selector-button { color: #F0F0F0; }

          .group:hover .group-hover\\:text-\\[\\#E5E5E5\\] { color: #E5E5E5; }
          .group:hover .group-hover\\:text-\\[\\#F5F5F5\\] { color: #F5F5F5; }
          .group:hover .group-hover\\:text-\\[\\#9A9A9A\\] { color: #9A9A9A; }
          .group:hover .group-hover\\:scale-110 { transform: scale(1.1); }

          .backdrop-blur-md { backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
          .backdrop-blur-sm { backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }

          .divide-y > * + * { border-top: 1px solid; }
          .divide-\\[\\#262626\\] > * + * { border-color: #262626; }
        `}</style>
        {!session && <LoginScreen onLogin={(role, user) => setSession({ role, user })} />}
        {session?.role === "front_desk" && <FrontDeskInterface user={session.user} onLogout={() => setSession(null)} />}
        {session?.role === "coach" && <CoachInterface user={session.user} onLogout={() => setSession(null)} />}
        {session?.role === "general_manager" && <GeneralManagerInterface user={session.user} onLogout={() => setSession(null)} />}
        {session?.role === "coaches_manager" && <CoachesManagerInterface user={session.user} onLogout={() => setSession(null)} />}
        {session?.role === "classes_manager" && <ClassesManagerInterface user={session.user} onLogout={() => setSession(null)} />}
        {session?.role === "accountant" && <AccountantInterface user={session.user} onLogout={() => setSession(null)} />}
        {session?.role === "founder" && <FounderInterface user={session.user} onLogout={() => setSession(null)} />}
        <Toast msg={toastMsg} onClose={() => setToastMsg("")} />
      </div>
    </AppCtx.Provider>
  );
}

export default App;
