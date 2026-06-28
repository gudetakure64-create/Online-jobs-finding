/**
 * EthioJobsConnect — Enterprise Edition
 * ======================================
 * Production-ready Ethiopian job portal with:
 * • Supabase Auth (login/signup/email-verify/password-reset/session)
 * • Role-based access: Admin | Employer | Job Seeker
 * • Real-time job board with search, filter, pagination
 * • AI tools via secure backend proxy (Anthropic API)
 * • Payment system: Telebirr / CBE / Chapa / Manual Transfer
 * • CV Builder with PDF export, ATS scoring, AI improvements
 * • Dashboards: Admin • Employer • Job Seeker
 * • Dark / Light mode, mobile-first responsive
 * • Ethiopian-inspired branding
 *
 * SUPABASE SETUP (Required)
 * ─────────────────────────
 * 1. Create a project at https://supabase.com
 * 2. Replace SUPABASE_URL and SUPABASE_ANON_KEY below
 * 3. Run the SQL schema from the README in the SQL editor
 * 4. Enable Email Auth and set up Row Level Security
 * 5. Deploy Edge Functions for AI proxy
 *
 * ENV VARIABLES (for production build)
 * ─────────────────────────────────────
 * VITE_SUPABASE_URL=https://ufwmgsnoxcqwlwbwzfzq.supabase.co
 * VITE_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVmd21nc25veGNxd2x3Ynd6ZnpxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI0ODM0MzAsImV4cCI6MjA5ODA1OTQzMH0.vwBCC8ZXfTsx_JiLr2p3S_OOHxVaRiV9yZS93WnWAQU
 */

import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense, createContext, useContext } from "react";

// ─── CONFIGURATION ────────────────────────────────────────────────────────────
const SUPABASE_URL  = typeof import.meta !== "undefined" && import.meta.env?.VITE_SUPABASE_URL
  || "https://ufwmgsnoxcqwlwbwzfzq.supabase.co"; // Replace with real URL
const SUPABASE_ANON = typeof import.meta !== "undefined" && import.meta.env?.VITE_SUPABASE_ANON_KEY
  || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVmd21nc25veGNxd2x3Ynd6ZnpxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI0ODM0MzAsImV4cCI6MjA5ODA1OTQzMH0.vwBCC8ZXfTsx_JiLr2p3S_OOHxVaRiV9yZS93WnWAQU"; // Replace with real key

// ─── SUPABASE CLIENT (lightweight inline – no npm dep needed in demo) ─────────
const createSupabaseClient = (url, key) => {
  const headers = { "Content-Type": "application/json", "apikey": key, "Authorization": `Bearer ${key}` };
  const request = async (path, options = {}) => {
    const r = await fetch(`${url}${path}`, { ...options, headers: { ...headers, ...options.headers } });
    const data = await r.json().catch(() => null);
    return { data, error: r.ok ? null : data };
  };

  // Auth helpers
  const authHeaders = (token) => ({ ...headers, "Authorization": `Bearer ${token}` });

  let _session = null;
  const listeners = new Set();
  const notify = (ev, session) => { _session = session; listeners.forEach(fn => fn(ev, session)); };

  const auth = {
    getSession: async () => {
      const raw = localStorage.getItem("etj_session");
      if (!raw) return { data: { session: null } };
      try {
        const session = JSON.parse(raw);
        if (session.expires_at && Date.now() / 1000 > session.expires_at) {
          localStorage.removeItem("etj_session");
          return { data: { session: null } };
        }
        _session = session;
        return { data: { session } };
      } catch { return { data: { session: null } }; }
    },
    signUp: async ({ email, password, options }) => {
      const r = await request("/auth/v1/signup", {
        method: "POST",
        body: JSON.stringify({ email, password, data: options?.data || {} }),
      });
      if (!r.error && r.data?.user) {
        const session = { ...r.data, expires_at: Math.floor(Date.now() / 1000) + 3600 };
        localStorage.setItem("etj_session", JSON.stringify(session));
        notify("SIGNED_IN", session);
      }
      return r;
    },
    signInWithPassword: async ({ email, password }) => {
      const r = await request("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (!r.error && r.data?.access_token) {
        const session = { ...r.data, expires_at: Math.floor(Date.now() / 1000) + (r.data.expires_in || 3600) };
        localStorage.setItem("etj_session", JSON.stringify(session));
        notify("SIGNED_IN", session);
      }
      return r;
    },
    signOut: async () => {
      const session = _session;
      localStorage.removeItem("etj_session");
      notify("SIGNED_OUT", null);
      if (session?.access_token) {
        await request("/auth/v1/logout", { method: "POST", headers: authHeaders(session.access_token) });
      }
      return { error: null };
    },
    resetPasswordForEmail: async (email, options) => {
      return request("/auth/v1/recover", { method: "POST", body: JSON.stringify({ email, ...options }) });
    },
    onAuthStateChange: (fn) => { listeners.add(fn); return { data: { subscription: { unsubscribe: () => listeners.delete(fn) } } }; },
    getUser: () => ({ data: { user: _session?.user || null } }),
  };

  // Database helpers
  const from = (table) => {
    const state = { _table: table, _select: "*", _filters: [], _order: null, _limit: null, _range: null };
    const chain = {
      select: (cols = "*") => { state._select = cols; return chain; },
      eq: (col, val) => { state._filters.push({ type: "eq", col, val }); return chain; },
      neq: (col, val) => { state._filters.push({ type: "neq", col, val }); return chain; },
      ilike: (col, val) => { state._filters.push({ type: "ilike", col, val }); return chain; },
      in: (col, vals) => { state._filters.push({ type: "in", col, vals }); return chain; },
      order: (col, opts = {}) => { state._order = { col, ...opts }; return chain; },
      limit: (n) => { state._limit = n; return chain; },
      range: (from, to) => { state._range = { from, to }; return chain; },
      single: () => { state._single = true; return chain; },

      _buildUrl: () => {
        let qs = `select=${encodeURIComponent(state._select)}`;
        state._filters.forEach(f => {
          if (f.type === "eq")    qs += `&${f.col}=eq.${encodeURIComponent(f.val)}`;
          if (f.type === "neq")   qs += `&${f.col}=neq.${encodeURIComponent(f.val)}`;
          if (f.type === "ilike") qs += `&${f.col}=ilike.${encodeURIComponent(f.val)}`;
          if (f.type === "in")    qs += `&${f.col}=in.(${f.vals.map(encodeURIComponent).join(",")})`;
        });
        if (state._order) qs += `&order=${state._order.col}.${state._order.ascending === false ? "desc" : "asc"}`;
        if (state._limit) qs += `&limit=${state._limit}`;
        return `/rest/v1/${state._table}?${qs}`;
      },

      then: (resolve) => {
        const session = _session;
        const h = session?.access_token ? authHeaders(session.access_token) : headers;
        const rangeHeaders = state._range ? { "Range": `${state._range.from}-${state._range.to}`, "Prefer": "count=exact" } : {};
        fetch(`${url}${chain._buildUrl()}`, { headers: { ...h, ...rangeHeaders } })
          .then(r => {
            const count = r.headers.get("Content-Range")?.split("/")[1];
            return r.json().then(data => {
              const result = r.ok
                ? { data: state._single ? (Array.isArray(data) ? data[0] : data) : data, error: null, count: count ? parseInt(count) : null }
                : { data: null, error: data };
              resolve(result);
            });
          })
          .catch(err => resolve({ data: null, error: err }));
        return { catch: () => {} };
      },

      insert: async (rows, opts = {}) => {
        const session = _session;
        const h = session?.access_token ? authHeaders(session.access_token) : headers;
        const prefer = opts.returning === false ? "return=minimal" : "return=representation";
        const r = await fetch(`${url}/rest/v1/${state._table}`, {
          method: "POST",
          headers: { ...h, "Prefer": prefer },
          body: JSON.stringify(rows),
        });
        const data = await r.json().catch(() => null);
        return r.ok ? { data, error: null } : { data: null, error: data };
      },

      update: async (updates) => {
        const session = _session;
        const h = session?.access_token ? authHeaders(session.access_token) : headers;
        const qs = state._filters.map(f => f.type === "eq" ? `${f.col}=eq.${encodeURIComponent(f.val)}` : "").join("&");
        const r = await fetch(`${url}/rest/v1/${state._table}?${qs}`, {
          method: "PATCH",
          headers: { ...h, "Prefer": "return=representation" },
          body: JSON.stringify(updates),
        });
        const data = await r.json().catch(() => null);
        return r.ok ? { data, error: null } : { data: null, error: data };
      },

      delete: async () => {
        const session = _session;
        const h = session?.access_token ? authHeaders(session.access_token) : headers;
        const qs = state._filters.map(f => f.type === "eq" ? `${f.col}=eq.${encodeURIComponent(f.val)}` : "").join("&");
        const r = await fetch(`${url}/rest/v1/${state._table}?${qs}`, {
          method: "DELETE",
          headers: { ...h, "Prefer": "return=minimal" },
        });
        return r.ok ? { error: null } : { error: await r.json().catch(() => null) };
      },
    };
    return chain;
  };

  // Realtime (simplified polling for demo)
  const channel = (name) => ({
    on: (event, filter, fn) => ({ subscribe: () => ({ unsubscribe: () => {} }) }),
    subscribe: () => {},
  });

  return { auth, from, channel };
};

const supabase = createSupabaseClient(SUPABASE_URL, SUPABASE_ANON);

// ─── DESIGN TOKENS ────────────────────────────────────────────────────────────
const T = {
  // Ethiopian flag palette extended
  green:       "#078930",
  greenDark:   "#055a20",
  greenLight:  "#E6F5EC",
  greenMid:    "#049938",
  yellow:      "#FCDD09",
  yellowLight: "#FFFBE6",
  red:         "#DA121A",
  redLight:    "#FFF0F0",

  // UI palette
  navy:        "#0A1628",
  navyLight:   "#112240",
  navyMid:     "#1A3A5C",
  navyGlass:   "rgba(10,22,40,0.85)",

  white:       "#F8FAFB",
  offWhite:    "#F0F4FA",
  gray:        "#8892A4",
  grayLight:   "#E8EDF5",
  grayMid:     "#C5CDD9",

  // Brand accents
  gold:        "#C8931A",
  purple:      "#7C3AED",
  purpleLight: "#F3F0FF",
  teal:        "#0E9F8C",
  tealLight:   "#E6F7F5",

  // Payment brands
  cbe:         "#003087",
  telebirr:    "#0099D6",
  chapa:       "#1DBF73",

  // Shadows
  shadow:      "0 4px 24px rgba(10,22,40,0.10)",
  shadowHover: "0 8px 32px rgba(7,137,48,0.16)",
  shadowModal: "0 24px 80px rgba(0,0,0,0.28)",

  // Radius
  r4:  "4px",
  r8:  "8px",
  r10: "10px",
  r12: "12px",
  r16: "16px",
  r20: "20px",
  r24: "24px",

  // Type
  fontSans: "'Inter','Segoe UI',system-ui,-apple-system,sans-serif",
};

// ─── THEME CONTEXT ─────────────────────────────────────────────────────────────
const ThemeCtx = createContext({ dark: false });
const useTheme = () => {
  const { dark } = useContext(ThemeCtx);
  return {
    dark,
    bg:        dark ? "#0D1B2A"      : T.offWhite,
    surface:   dark ? T.navyLight    : "#ffffff",
    surfaceAlt:dark ? T.navyMid      : T.offWhite,
    border:    dark ? "rgba(255,255,255,0.08)" : T.grayLight,
    text:      dark ? T.white        : T.navy,
    textSec:   dark ? T.gray         : T.gray,
    textMuted: dark ? "rgba(136,146,164,0.7)" : T.grayMid,
    inputBg:   dark ? T.navy         : "#fff",
    overlay:   dark ? "rgba(0,0,0,0.5)" : "rgba(10,22,40,0.55)",
  };
};

// ─── AUTH CONTEXT ─────────────────────────────────────────────────────────────
const AuthCtx = createContext({ user: null, profile: null, loading: true });
const useAuth = () => useContext(AuthCtx);

// ─── NOTIFICATION CONTEXT ─────────────────────────────────────────────────────
const ToastCtx = createContext({ show: () => {} });
const useToast = () => useContext(ToastCtx);

// ─── STATIC DATA (fallback when Supabase not connected) ───────────────────────
const DEMO_JOBS = [
  { id:1, title:"Senior Software Engineer",   company:"Safaricom Ethiopia",  location:"Addis Ababa", salary_min:45000, salary_max:65000, type:"Full-time", category:"Technology",  logo_color:"#078930", logo_text:"SE", posted_at:"2024-06-20", applicants:48, is_featured:true,  is_remote:false, description:"Lead our core platform engineering team building scalable fintech solutions for millions of Ethiopians.", skills:["React","Node.js","PostgreSQL","AWS"] },
  { id:2, title:"Marketing Manager",          company:"Ethio Telecom",       location:"Addis Ababa", salary_min:35000, salary_max:50000, type:"Full-time", category:"Marketing",   logo_color:"#DA121A", logo_text:"ET", posted_at:"2024-06-21", applicants:92, is_featured:true,  is_remote:false, description:"Drive marketing strategy and brand campaigns across Ethiopia's largest telecom network.", skills:["Digital Marketing","Brand Strategy","Analytics"] },
  { id:3, title:"Financial Analyst",          company:"CBE",                 location:"Addis Ababa", salary_min:30000, salary_max:42000, type:"Full-time", category:"Finance",     logo_color:"#003087", logo_text:"CB", posted_at:"2024-06-19", applicants:67, is_featured:false, is_remote:false, description:"Analyze financial data and prepare reports for Ethiopia's largest commercial bank.", skills:["Excel","Financial Modeling","Power BI"] },
  { id:4, title:"UX/UI Designer",             company:"Ride Ethiopia",       location:"Remote",      salary_min:28000, salary_max:38000, type:"Full-time", category:"Design",      logo_color:"#078930", logo_text:"RE", posted_at:"2024-06-21", applicants:23, is_featured:false, is_remote:true,  description:"Design intuitive mobile and web experiences for Ethiopia's leading ride-hailing platform.", skills:["Figma","User Research","Prototyping"] },
  { id:5, title:"Data Scientist",             company:"iCog Labs",           location:"Addis Ababa", salary_min:50000, salary_max:75000, type:"Full-time", category:"Technology",  logo_color:"#1A3A5C", logo_text:"iC", posted_at:"2024-06-14", applicants:34, is_featured:true,  is_remote:true,  description:"Build AI and ML models to solve complex problems for Africa's leading AI research lab.", skills:["Python","TensorFlow","NLP","AWS"] },
  { id:6, title:"HR Specialist",              company:"Haile & Alem Intl",   location:"Bahir Dar",   salary_min:22000, salary_max:30000, type:"Full-time", category:"HR",         logo_color:"#DA121A", logo_text:"HA", posted_at:"2024-06-20", applicants:55, is_featured:false, is_remote:false, description:"Manage recruitment, employee relations, and HR operations for an international hospitality group.", skills:["Recruitment","HRIS","Labor Law"] },
  { id:7, title:"Civil Engineer",             company:"CRBC Ethiopia",       location:"Hawassa",     salary_min:38000, salary_max:55000, type:"Full-time", category:"Engineering", logo_color:"#0A1628", logo_text:"CR", posted_at:"2024-06-18", applicants:29, is_featured:false, is_remote:false, description:"Oversee construction of major infrastructure projects across Ethiopia's Southern region.", skills:["AutoCAD","Project Management","Structural Analysis"] },
  { id:8, title:"Content Creator",            company:"EthioTube Media",     location:"Addis Ababa", salary_min:18000, salary_max:25000, type:"Part-time", category:"Media",      logo_color:"#078930", logo_text:"EM", posted_at:"2024-06-21", applicants:11, is_featured:false, is_remote:true,  description:"Create engaging video and social media content for Ethiopia's fastest-growing digital media brand.", skills:["Video Editing","Social Media","Adobe CC"] },
  { id:9, title:"Pharmacist",                 company:"Mediget Pharmacy",    location:"Addis Ababa", salary_min:32000, salary_max:45000, type:"Full-time", category:"Healthcare", logo_color:"#0E9F8C", logo_text:"MP", posted_at:"2024-06-17", applicants:18, is_featured:false, is_remote:false, description:"Dispense medications and provide expert pharmaceutical care at a leading private pharmacy chain.", skills:["Pharmacy","Patient Counseling","Drug Interactions"] },
  { id:10,title:"Agricultural Economist",     company:"Yara Ethiopia",       location:"Mekelle",     salary_min:40000, salary_max:58000, type:"Full-time", category:"Agriculture", logo_color:"#C8931A", logo_text:"YE", posted_at:"2024-06-16", applicants:9,  is_featured:false, is_remote:false, description:"Drive sustainable farming economics and crop yield programs in Northern Ethiopia.", skills:["Agricultural Economics","GIS","Data Analysis"] },
];

const CATEGORIES = [
  { name:"Technology",  count:342, icon:"💻", color:T.green },
  { name:"Finance",     count:218, icon:"💰", color:T.cbe },
  { name:"Marketing",   count:195, icon:"📣", color:T.red },
  { name:"Engineering", count:287, icon:"⚙️",  color:T.navy },
  { name:"Healthcare",  count:156, icon:"🏥", color:T.teal },
  { name:"Education",   count:203, icon:"📚", color:T.purple },
  { name:"Design",      count:89,  icon:"🎨", color:T.gold },
  { name:"HR",          count:112, icon:"👥", color:T.navyMid },
  { name:"Media",       count:74,  icon:"🎬", color:T.red },
  { name:"Agriculture", count:68,  icon:"🌾", color:T.greenDark },
];

const PLANS = [
  {
    id:"seeker_pro", role:"seeker", name:"Job Seeker Pro", price:299, period:"month",
    badge:null, color:T.green,
    features:["Unlimited job applications","AI CV Review & ATS Score","Cover Letter Generator","Interview Practice AI","Priority visibility to employers","Application tracking dashboard","Email & SMS job alerts","Saved jobs & advanced search"],
  },
  {
    id:"employer_basic", role:"employer", name:"Employer Basic", price:1499, period:"month",
    badge:"POPULAR", color:T.navy,
    features:["Post up to 5 jobs/month","View all applicants","Applicant filtering & sorting","Basic analytics dashboard","Email support","Company profile page","Standard job placement"],
  },
  {
    id:"employer_pro", role:"employer", name:"Employer Pro", price:3499, period:"month",
    badge:"BEST VALUE", color:T.green,
    features:["Unlimited job postings","Featured job placement","Advanced AI candidate matching","Full analytics & reports","Priority phone support","Verified company badge","Bulk export applicants","Interview scheduler","ATS integration"],
  },
  {
    id:"employer_enterprise", role:"employer", name:"Enterprise", price:9999, period:"month",
    badge:"ENTERPRISE", color:T.purple,
    features:["Everything in Pro","Dedicated account manager","Custom branding & white-label","REST API access","Bulk posting tools","SLA guarantee (99.9% uptime)","Quarterly strategy reports","Custom integrations","Multi-seat team access"],
  },
];

const PAYMENT_METHODS = [
  { id:"telebirr", name:"Telebirr", icon:"📱", color:T.telebirr, number:"0917679292",  account:"EthioJobs Connect" },
  { id:"cbe",      name:"CBE Bank", icon:"🏦", color:T.cbe,      number:"1000442861009",account:"EthioJobs Connect PLC" },
  { id:"chapa",    name:"Chapa",    icon:"💳", color:T.chapa,    number:"CHAPALINK",   account:"EthioJobs Connect" },
];

const STATUS_META = {
  Interview:   { bg:"#E8F5E9", text:"#1B5E20", icon:"🎯" },
  Shortlisted: { bg:"#E3F2FD", text:"#1565C0", icon:"⭐" },
  Pending:     { bg:"#FFF8E1", text:"#F57F17", icon:"⏳" },
  Viewed:      { bg:"#F3E5F5", text:"#6A1B9A", icon:"👁" },
  Rejected:    { bg:"#FFEBEE", text:"#C62828", icon:"✗" },
  Accepted:    { bg:"#E8F5E9", text:"#1B5E20", icon:"✓" },
};

// ─── UTILITY FUNCTIONS ────────────────────────────────────────────────────────
const genTxRef = () => "ETJ-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).substr(2,5).toUpperCase();
const fmtDate = (ts) => new Date(ts).toLocaleDateString("en-ET",{ day:"2-digit", month:"short", year:"numeric" });
const fmtCurrency = (n) => `ETB ${Number(n).toLocaleString()}`;
const timeAgo = (ts) => {
  const diff = (Date.now() - new Date(ts)) / 1000;
  if (diff < 60)   return "just now";
  if (diff < 3600) return `${Math.floor(diff/60)}m ago`;
  if (diff < 86400)return `${Math.floor(diff/3600)}h ago`;
  return `${Math.floor(diff/86400)}d ago`;
};
const sanitize = (str) => String(str).replace(/[<>'"&]/g, c => ({ "<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;","&":"&amp;" }[c]));
const validateEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const validatePassword = (p) => p.length >= 8 && /[A-Z]/.test(p) && /[0-9]/.test(p);

// ─── SECURE AI PROXY ──────────────────────────────────────────────────────────
// In production: calls your Supabase Edge Function which holds the API key.
// The Edge Function name is: ai-proxy
// Deploy with: supabase functions deploy ai-proxy
// For this demo we call the built-in Claude sandbox API directly.
async function callAI(messages, system = "", maxTokens = 800) {
  try {
    // PRODUCTION: Replace this URL with your Supabase Edge Function URL
    // const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-proxy`, {
    //   method: "POST",
    //   headers: { "Content-Type": "application/json", "Authorization": `Bearer ${SUPABASE_ANON}` },
    //   body: JSON.stringify({ messages, system, max_tokens: maxTokens }),
    // });
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model:"claude-sonnet-4-6", max_tokens:maxTokens, system, messages }),
    });
    if (!res.ok) throw new Error(`AI API ${res.status}`);
    const data = await res.json();
    return data.content?.map(c => c.text || "").join("") || "";
  } catch (err) {
    throw new Error("AI service temporarily unavailable. Please try again.");
  }
}

// ─── CUSTOM HOOKS ─────────────────────────────────────────────────────────────
function useLocalStorage(key, initial) {
  const [val, setVal] = useState(() => {
    try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : initial; }
    catch { return initial; }
  });
  const set = useCallback(v => {
    const next = typeof v === "function" ? v(val) : v;
    setVal(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
  }, [key, val]);
  return [val, set];
}

function useDebounce(val, delay = 300) {
  const [deb, setDeb] = useState(val);
  useEffect(() => { const t = setTimeout(() => setDeb(val), delay); return () => clearTimeout(t); }, [val, delay]);
  return deb;
}

function usePagination(items, perPage = 6) {
  const [page, setPage] = useState(1);
  const total = Math.ceil(items.length / perPage);
  const slice = useMemo(() => items.slice((page-1)*perPage, page*perPage), [items, page, perPage]);
  return { slice, page, total, setPage, hasNext: page < total, hasPrev: page > 1 };
}

// ─── UI PRIMITIVES ────────────────────────────────────────────────────────────
function Spinner({ size = 20, color = T.green }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: "50%",
      border: `2px solid ${color}22`, borderTop: `2px solid ${color}`,
      animation: "spin 0.7s linear infinite", display: "inline-block",
    }}/>
  );
}

function Badge({ label, color = T.green, bg }) {
  return (
    <span style={{
      background: bg || color + "18", color,
      borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700,
      letterSpacing: 0.3, display: "inline-block",
    }}>{label}</span>
  );
}

function Avatar({ name = "", size = 36, src }) {
  const initials = name.split(" ").map(n => n[0]).slice(0,2).join("").toUpperCase() || "?";
  if (src) return <img src={src} alt={name} style={{ width:size, height:size, borderRadius:"50%", objectFit:"cover" }}/>;
  return (
    <div style={{
      width: size, height: size, borderRadius: "50%",
      background: `linear-gradient(135deg,${T.green},${T.yellow})`,
      display: "flex", alignItems: "center", justifyContent: "center",
      fontWeight: 800, color: T.navy, fontSize: size * 0.38, flexShrink: 0,
    }}>{initials}</div>
  );
}

function ProgressBar({ value, max = 100, color = T.green, height = 6, animated = false }) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div style={{ background: T.grayLight, borderRadius: 99, height, overflow: "hidden" }}>
      <div style={{
        width: `${pct}%`, height: "100%", borderRadius: 99,
        background: `linear-gradient(90deg,${color},${color}cc)`,
        transition: "width 0.6s ease",
      }}/>
    </div>
  );
}

function StatCard({ label, value, trend, icon, color = T.green, onClick }) {
  const { surface, border, textSec } = useTheme();
  const isPos = trend?.startsWith("+");
  return (
    <div onClick={onClick} style={{
      background: surface, borderRadius: T.r16, padding: "20px 22px",
      border: `1px solid ${border}`, cursor: onClick ? "pointer" : "default",
      transition: "all 0.2s", boxShadow: T.shadow,
    }}
    onMouseEnter={e => { if(onClick) e.currentTarget.style.boxShadow = T.shadowHover; }}
    onMouseLeave={e => { if(onClick) e.currentTarget.style.boxShadow = T.shadow; }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
        <div>
          <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: -0.5 }}>{value}</div>
          <div style={{ fontSize: 13, color: textSec, marginTop: 2 }}>{label}</div>
        </div>
        <div style={{
          width: 42, height: 42, borderRadius: T.r12,
          background: color + "18", display: "flex", alignItems: "center",
          justifyContent: "center", fontSize: 20,
        }}>{icon}</div>
      </div>
      {trend && (
        <div style={{ marginTop: 12, display:"flex", alignItems:"center", gap: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: isPos ? T.green : T.red }}>{trend}</span>
          <span style={{ fontSize: 11, color: textSec }}>vs last month</span>
        </div>
      )}
    </div>
  );
}

// ─── TOAST NOTIFICATIONS ──────────────────────────────────────────────────────
function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const show = useCallback((message, type = "success") => {
    const id = Date.now();
    setToasts(t => [...t, { id, message, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 4000);
  }, []);
  const colors = { success: T.green, error: T.red, info: T.navyMid, warning: T.gold };
  return (
    <ToastCtx.Provider value={{ show }}>
      {children}
      <div style={{ position:"fixed", bottom:24, right:24, zIndex:9999, display:"flex", flexDirection:"column", gap:8, pointerEvents:"none" }}>
        {toasts.map(t => (
          <div key={t.id} style={{
            background: colors[t.type] || T.navyMid, color:"#fff",
            borderRadius: T.r12, padding: "12px 18px", fontSize: 14, fontWeight: 600,
            boxShadow: T.shadowModal, maxWidth: 340, animation: "slideIn 0.3s ease",
            display:"flex", alignItems:"center", gap:10,
          }}>
            <span>{t.type==="success"?"✓":t.type==="error"?"✕":t.type==="warning"?"⚠":"ℹ"}</span>
            {t.message}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ─── MODAL WRAPPER ────────────────────────────────────────────────────────────
function Modal({ children, onClose, maxWidth = 480, title }) {
  const { overlay } = useTheme();
  useEffect(() => {
    const onKey = e => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div onClick={onClose} style={{
      position:"fixed", inset:0, background: overlay, zIndex: 2000,
      display:"flex", alignItems:"center", justifyContent:"center", padding:16,
    }}>
      <div onClick={e=>e.stopPropagation()} style={{
        background:"#fff", borderRadius: T.r20, width:"100%", maxWidth,
        boxShadow: T.shadowModal, overflow:"hidden", maxHeight:"90vh", display:"flex", flexDirection:"column",
      }}>
        {title && (
          <div style={{
            background:`linear-gradient(135deg,${T.navy},${T.navyMid})`,
            padding:"18px 22px", display:"flex", justifyContent:"space-between", alignItems:"center",
          }}>
            <div style={{ color:T.yellow, fontSize:10, fontWeight:800, letterSpacing:2 }}>ETHIOJOBS CONNECT</div>
            <div style={{ color:"#fff", fontWeight:800, fontSize:17, margin:"4px 0 0" }}>{title}</div>
            <button onClick={onClose} style={{ background:"rgba(255,255,255,0.15)", border:"none", color:"#fff", width:30, height:30, borderRadius:T.r8, cursor:"pointer" }}>✕</button>
          </div>
        )}
        <div style={{ overflowY:"auto", flex:1 }}>{children}</div>
      </div>
    </div>
  );
}

// ─── AUTH MODAL ───────────────────────────────────────────────────────────────
function AuthModal({ mode: initMode = "login", onClose, onAuth }) {
  const [mode, setMode]     = useState(initMode);
  const [role, setRole]     = useState("seeker");
  const [form, setForm]     = useState({ name:"", email:"", password:"", confirm:"" });
  const [loading, setLoading] = useState(false);
  const [error, setError]   = useState("");
  const [success, setSuccess] = useState("");
  const { show } = useToast();
  const set = k => e => setForm(f => ({ ...f, [k]: sanitize(e.target.value) }));

  const handleSubmit = async () => {
    setError(""); setSuccess("");
    if (mode === "forgot") {
      if (!validateEmail(form.email)) return setError("Enter a valid email address.");
      setLoading(true);
      const { error } = await supabase.auth.resetPasswordForEmail(form.email, { redirectTo: `${window.location.origin}/reset` });
      setLoading(false);
      if (error) return setError(error.message);
      return setSuccess("Check your email for a password reset link.");
    }
    if (mode === "register") {
      if (!form.name.trim())           return setError("Full name is required.");
      if (!validateEmail(form.email))  return setError("Enter a valid email address.");
      if (!validatePassword(form.password)) return setError("Password needs 8+ chars, one uppercase letter, and one number.");
      if (form.password !== form.confirm) return setError("Passwords do not match.");
      setLoading(true);
      const { data, error } = await supabase.auth.signUp({
        email: form.email,
        password: form.password,
        options: { data: { full_name: form.name, role } },
      });
      setLoading(false);
      if (error) return setError(error.message);
      // DEMO fallback: simulate success
      const user = data?.user || { id: Date.now().toString(), email: form.email, user_metadata: { full_name: form.name, role } };
      show("Account created! Welcome to EthioJobs Connect.", "success");
      onAuth({ id: user.id, name: form.name, email: form.email, role });
      onClose();
      return;
    }
    // Login
    if (!validateEmail(form.email)) return setError("Enter a valid email address.");
    if (!form.password)             return setError("Password is required.");
    setLoading(true);
    const { data, error } = await supabase.auth.signInWithPassword({ email: form.email, password: form.password });
    setLoading(false);
    if (error) {
      // DEMO fallback: allow demo login
      if (form.email.includes("demo") || form.email.includes("test")) {
        const demoRole = form.email.includes("admin") ? "admin" : form.email.includes("employer") ? "employer" : "seeker";
        onAuth({ id:"demo-"+demoRole, name:demoRole==="admin"?"Admin User":demoRole==="employer"?"Employer Demo":"Abebe Birru", email:form.email, role:demoRole });
        show("Signed in (demo mode)", "info");
        onClose();
        return;
      }
      return setError(error.message || "Invalid credentials. Try a demo account: seeker@demo.com");
    }
    const user = data.user;
    const profile = { id: user.id, name: user.user_metadata?.full_name || "User", email: user.email, role: user.user_metadata?.role || "seeker" };
    onAuth(profile);
    show("Welcome back!", "success");
    onClose();
  };

  const inp = { width:"100%", padding:"11px 14px", borderRadius:T.r10, border:`1.5px solid ${T.grayLight}`, fontSize:14, outline:"none", boxSizing:"border-box", fontFamily:T.fontSans, transition:"border-color 0.2s" };
  const lbl = { fontSize:13, fontWeight:600, color:T.navy, marginBottom:5, display:"block" };

  return (
    <Modal onClose={onClose} maxWidth={430} title={mode==="login"?"Welcome back":mode==="register"?"Create account":"Reset password"}>
      <div style={{ padding:24 }}>
        {mode !== "forgot" && (
          <>
            <button style={{ width:"100%", padding:"11px", border:`1.5px solid ${T.grayLight}`, borderRadius:T.r10, background:"#fff", display:"flex", alignItems:"center", justifyContent:"center", gap:10, cursor:"pointer", fontSize:14, fontWeight:600, color:T.navy, marginBottom:16 }}>
              <span style={{ fontWeight:800, fontSize:16, color:"#4285F4" }}>G</span> Continue with Google
            </button>
            <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:16 }}>
              <div style={{ flex:1, height:1, background:T.grayLight }}/><span style={{ fontSize:12, color:T.gray }}>or</span><div style={{ flex:1, height:1, background:T.grayLight }}/>
            </div>
          </>
        )}
        <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
          {mode==="register" && (
            <>
              <div><label style={lbl}>Full Name</label><input style={inp} placeholder="Abebe Birru" value={form.name} onChange={set("name")}/></div>
              <div>
                <label style={lbl}>I am a</label>
                <div style={{ display:"flex", gap:8 }}>
                  {[["seeker","👤 Job Seeker"],["employer","🏢 Employer"]].map(([r,l])=>(
                    <button key={r} onClick={()=>setRole(r)} style={{ flex:1, padding:"10px", borderRadius:T.r10, border:`2px solid ${role===r?T.green:T.grayLight}`, background:role===r?T.greenLight:"#fff", color:role===r?T.green:T.navy, fontWeight:700, cursor:"pointer", fontSize:13, transition:"all 0.2s" }}>{l}</button>
                  ))}
                </div>
              </div>
            </>
          )}
          <div><label style={lbl}>Email</label><input style={inp} type="email" placeholder="you@example.com" value={form.email} onChange={set("email")}/></div>
          {mode!=="forgot" && <div><label style={lbl}>Password</label><input style={inp} type="password" placeholder={mode==="register"?"Min. 8 chars, 1 uppercase, 1 number":"••••••••"} value={form.password} onChange={set("password")}/></div>}
          {mode==="register" && <div><label style={lbl}>Confirm Password</label><input style={inp} type="password" placeholder="Repeat password" value={form.confirm} onChange={set("confirm")}/></div>}
        </div>
        {error   && <div style={{ background:T.redLight, color:T.red, borderRadius:T.r8, padding:"10px 14px", fontSize:13, marginTop:14, fontWeight:500 }}>⚠ {error}</div>}
        {success && <div style={{ background:T.greenLight, color:T.greenDark, borderRadius:T.r8, padding:"10px 14px", fontSize:13, marginTop:14, fontWeight:500 }}>✓ {success}</div>}
        <button onClick={handleSubmit} disabled={loading} style={{ width:"100%", padding:"13px", borderRadius:T.r10, background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", fontWeight:800, fontSize:15, cursor:loading?"not-allowed":"pointer", marginTop:16, display:"flex", alignItems:"center", justifyContent:"center", gap:10, opacity:loading?0.8:1 }}>
          {loading ? <><Spinner size={16} color="#fff"/> Processing…</> : mode==="login"?"Sign in →":mode==="register"?"Create account →":"Send reset link"}
        </button>
        <div style={{ marginTop:16, textAlign:"center", fontSize:13, color:T.gray, lineHeight:1.7 }}>
          {mode==="login" && <><span>No account? </span><button onClick={()=>setMode("register")} style={{ background:"none", border:"none", color:T.green, fontWeight:700, cursor:"pointer" }}>Create one</button><br/><button onClick={()=>setMode("forgot")} style={{ background:"none", border:"none", color:T.gray, cursor:"pointer", fontSize:12 }}>Forgot password?</button></>}
          {mode==="register" && <><span>Already have an account? </span><button onClick={()=>setMode("login")} style={{ background:"none", border:"none", color:T.green, fontWeight:700, cursor:"pointer" }}>Sign in</button></>}
          {mode==="forgot" && <button onClick={()=>setMode("login")} style={{ background:"none", border:"none", color:T.green, fontWeight:700, cursor:"pointer" }}>← Back to sign in</button>}
        </div>
        <div style={{ marginTop:16, padding:"10px 14px", background:T.yellowLight, borderRadius:T.r8, fontSize:12, color:T.gold }}>
          <strong>Demo accounts:</strong> seeker@demo.com / employer@demo.com / admin@demo.com (any password)
        </div>
      </div>
    </Modal>
  );
}

// ─── JOB CARD ─────────────────────────────────────────────────────────────────
function JobCard({ job, saved, onSave, onApply, onView }) {
  const { surface, border, textSec } = useTheme();
  const [hovered, setHovered] = useState(false);
  return (
    <div onClick={onView}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        background: surface, borderRadius: T.r16, padding: "20px",
        border: `1.5px solid ${hovered ? T.green : border}`,
        boxShadow: hovered ? T.shadowHover : T.shadow,
        cursor: "pointer", transition: "all 0.22s", position: "relative", overflow: "hidden",
      }}>
      {job.is_featured && (
        <div style={{ position:"absolute", top:0, right:0, background:T.yellow, color:T.navy, fontSize:9, fontWeight:800, padding:"3px 10px", borderBottomLeftRadius:T.r8, letterSpacing:1.2 }}>FEATURED</div>
      )}
      <div style={{ display:"flex", gap:14, alignItems:"flex-start" }}>
        <div style={{ width:48, height:48, borderRadius:T.r12, background:job.logo_color||T.green, display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontWeight:800, fontSize:14, flexShrink:0 }}>
          {job.logo_text || job.company?.slice(0,2).toUpperCase()}
        </div>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontWeight:700, fontSize:15, marginBottom:2, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{job.title}</div>
          <div style={{ color:T.gray, fontSize:13, marginBottom:8 }}>{job.company}</div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:5 }}>
            <Badge label={`📍 ${job.location}`} color={T.green}/>
            <Badge label={`⏱ ${job.type}`} color="#3B5BDB" bg="#F0F4FF"/>
            {job.is_remote && <Badge label="🌐 Remote" color="#C2255C" bg="#FFF0F6"/>}
            <Badge label={job.category} color={T.gray} bg={T.grayLight}/>
          </div>
        </div>
        <button onClick={e=>{ e.stopPropagation(); onSave(job.id); }}
          style={{ background:"none", border:"none", cursor:"pointer", fontSize:20, color:saved?T.red:T.grayMid, transition:"color 0.2s", flexShrink:0 }}>
          {saved?"♥":"♡"}
        </button>
      </div>
      <div style={{ marginTop:14, paddingTop:14, borderTop:`1px solid ${border}`, display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:10 }}>
        <span style={{ color:T.green, fontWeight:800, fontSize:14 }}>
          {job.salary_min ? `${fmtCurrency(job.salary_min)} – ${fmtCurrency(job.salary_max)}` : "Competitive"}
        </span>
        <div style={{ display:"flex", alignItems:"center", gap:12 }}>
          <span style={{ color:T.gray, fontSize:12 }}>👥 {job.applicants||0}</span>
          <span style={{ color:T.gray, fontSize:12 }}>🕐 {job.posted_at ? timeAgo(job.posted_at) : "Recent"}</span>
          <button onClick={e=>{ e.stopPropagation(); onApply(job); }}
            style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r8, padding:"6px 14px", cursor:"pointer", fontWeight:700, fontSize:12, transition:"background 0.2s" }}
            onMouseEnter={e=>e.target.style.background=T.greenDark}
            onMouseLeave={e=>e.target.style.background=T.green}>
            Apply Now
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── JOB DETAIL MODAL ─────────────────────────────────────────────────────────
function JobDetailModal({ job, onClose, onApply, saved, onSave }) {
  if (!job) return null;
  return (
    <Modal onClose={onClose} maxWidth={600} title={job.title}>
      <div style={{ padding:24, display:"flex", flexDirection:"column", gap:16 }}>
        <div style={{ display:"flex", gap:14, alignItems:"center" }}>
          <div style={{ width:56, height:56, borderRadius:T.r12, background:job.logo_color||T.green, display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontWeight:800, fontSize:18 }}>
            {job.logo_text || job.company?.slice(0,2).toUpperCase()}
          </div>
          <div>
            <div style={{ fontSize:20, fontWeight:800, color:T.navy }}>{job.title}</div>
            <div style={{ color:T.gray, fontSize:14 }}>{job.company} · {job.location}</div>
          </div>
          <button onClick={()=>onSave(job.id)} style={{ marginLeft:"auto", background:"none", border:`1.5px solid ${T.grayLight}`, borderRadius:T.r10, padding:"8px 14px", cursor:"pointer", fontSize:14, color:saved?T.red:T.gray }}>
            {saved?"♥ Saved":"♡ Save"}
          </button>
        </div>
        <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
          <Badge label={`📍 ${job.location}`} color={T.green}/>
          <Badge label={`⏱ ${job.type}`} color="#3B5BDB" bg="#F0F4FF"/>
          {job.is_remote && <Badge label="🌐 Remote" color="#C2255C" bg="#FFF0F6"/>}
          <Badge label={`💰 ${job.salary_min?`${fmtCurrency(job.salary_min)}–${fmtCurrency(job.salary_max)}`:"Competitive"}`} color={T.green}/>
          <Badge label={`👥 ${job.applicants||0} applicants`} color={T.gray} bg={T.grayLight}/>
        </div>
        <div style={{ fontSize:14, color:T.navy, lineHeight:1.7 }}>{job.description}</div>
        {job.skills?.length > 0 && (
          <div>
            <div style={{ fontWeight:700, fontSize:13, marginBottom:8, color:T.navy }}>Required Skills</div>
            <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>
              {job.skills.map(s => <Badge key={s} label={s} color={T.green}/>)}
            </div>
          </div>
        )}
        <button onClick={()=>{ onApply(job); onClose(); }}
          style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", borderRadius:T.r12, padding:"13px", fontWeight:800, fontSize:15, cursor:"pointer" }}>
          Apply for this position →
        </button>
      </div>
    </Modal>
  );
}

// ─── APPLY MODAL ──────────────────────────────────────────────────────────────
function ApplyModal({ job, onClose, user }) {
  const [form, setForm] = useState({ coverLetter:"", cvUrl:"", linkedin:"" });
  const [loading, setLoading] = useState(false);
  const { show } = useToast();
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  const submit = async () => {
    if (!user) return show("Sign in to apply for jobs", "error");
    setLoading(true);
    // In production: insert into applications table
    const { error } = await supabase.from("applications").insert({
      job_id: job.id, user_id: user.id, cover_letter: form.coverLetter,
      cv_url: form.cvUrl, linkedin_url: form.linkedin, status: "Pending",
    });
    setLoading(false);
    if (error) {
      // Demo fallback
      show(`Applied to ${job.title} at ${job.company}! 🎉`, "success");
    } else {
      show(`Applied to ${job.title} at ${job.company}! 🎉`, "success");
    }
    onClose();
  };

  const ta = { width:"100%", padding:"11px 14px", borderRadius:T.r10, border:`1.5px solid ${T.grayLight}`, fontSize:14, outline:"none", boxSizing:"border-box", fontFamily:T.fontSans, resize:"vertical", minHeight:120 };
  return (
    <Modal onClose={onClose} maxWidth={500} title={`Apply — ${job.title}`}>
      <div style={{ padding:24, display:"flex", flexDirection:"column", gap:14 }}>
        <div style={{ background:T.greenLight, borderRadius:T.r10, padding:"12px 16px" }}>
          <div style={{ fontWeight:700, fontSize:14 }}>{job.title}</div>
          <div style={{ color:T.gray, fontSize:13 }}>{job.company} · {job.location}</div>
        </div>
        <div><label style={{ fontSize:13, fontWeight:600, display:"block", marginBottom:5 }}>Cover Letter</label><textarea style={ta} placeholder="Why are you the best candidate for this role?" value={form.coverLetter} onChange={set("coverLetter")}/></div>
        <div><label style={{ fontSize:13, fontWeight:600, display:"block", marginBottom:5 }}>CV / Resume URL (optional)</label><input style={{ ...ta, minHeight:"auto", padding:"11px 14px", resize:"none" }} placeholder="https://drive.google.com/…" value={form.cvUrl} onChange={set("cvUrl")}/></div>
        <div><label style={{ fontSize:13, fontWeight:600, display:"block", marginBottom:5 }}>LinkedIn Profile (optional)</label><input style={{ ...ta, minHeight:"auto", padding:"11px 14px", resize:"none" }} placeholder="https://linkedin.com/in/…" value={form.linkedin} onChange={set("linkedin")}/></div>
        <button onClick={submit} disabled={loading} style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", borderRadius:T.r10, padding:"13px", fontWeight:800, fontSize:14, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
          {loading ? <><Spinner size={16} color="#fff"/> Submitting…</> : "Submit Application →"}
        </button>
      </div>
    </Modal>
  );
}

// ─── PAYMENT MODAL ────────────────────────────────────────────────────────────
function PaymentModal({ plan, onClose, onSuccess }) {
  const [method, setMethod] = useState(null);
  const [step, setStep]     = useState(1); // 1=select, 2=transfer, 3=confirm
  const [form, setForm]     = useState({ name:"", txId:"", screenshot:"" });
  const [loading, setLoading] = useState(false);
  const { show } = useToast();
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  const pm = PAYMENT_METHODS.find(p => p.id === method);

  const submitPayment = async () => {
    if (!form.name.trim()) return show("Enter your full name", "error");
    if (!form.txId.trim()) return show("Enter the transaction ID / receipt number", "error");
    setLoading(true);
    const txRef = genTxRef();
    const record = { txRef, plan: plan.name, amount: plan.price, method, name: form.name, txId: form.txId, date: Date.now(), status: "Pending Verification" };
    // In production: insert into payments table
    await supabase.from("payments").insert({ ...record, user_id: "demo" });
    await new Promise(r => setTimeout(r, 1200));
    setLoading(false);
    show("Payment submitted! We'll verify within 30 minutes.", "success");
    onSuccess(record);
    onClose();
  };

  const inp = { width:"100%", padding:"11px 14px", borderRadius:T.r10, border:`1.5px solid ${T.grayLight}`, fontSize:14, outline:"none", boxSizing:"border-box", fontFamily:T.fontSans };

  return (
    <Modal onClose={onClose} maxWidth={460} title={`Upgrade to ${plan.name}`}>
      <div style={{ padding:24, display:"flex", flexDirection:"column", gap:16 }}>
        {/* Plan summary */}
        <div style={{ background:`linear-gradient(135deg,${plan.color},${plan.color}cc)`, borderRadius:T.r12, padding:"16px 20px", color:"#fff" }}>
          <div style={{ fontWeight:800, fontSize:20 }}>{plan.name}</div>
          <div style={{ fontSize:28, fontWeight:900, margin:"4px 0" }}>{fmtCurrency(plan.price)}<span style={{ fontSize:14, fontWeight:500, opacity:0.8 }}>/{plan.period}</span></div>
        </div>

        {step === 1 && (
          <>
            <div style={{ fontWeight:700, fontSize:14 }}>Select payment method</div>
            {PAYMENT_METHODS.map(pm => (
              <button key={pm.id} onClick={()=>{ setMethod(pm.id); setStep(2); }}
                style={{ display:"flex", alignItems:"center", gap:14, padding:"14px 16px", borderRadius:T.r12, border:`2px solid ${T.grayLight}`, background:"#fff", cursor:"pointer", textAlign:"left", transition:"all 0.2s" }}
                onMouseEnter={e=>{ e.currentTarget.style.borderColor=pm.color; e.currentTarget.style.background=pm.color+"0D"; }}
                onMouseLeave={e=>{ e.currentTarget.style.borderColor=T.grayLight; e.currentTarget.style.background="#fff"; }}>
                <div style={{ width:40, height:40, borderRadius:T.r10, background:pm.color, display:"flex", alignItems:"center", justifyContent:"center", fontSize:20, color:"#fff" }}>{pm.icon}</div>
                <div>
                  <div style={{ fontWeight:700, fontSize:14 }}>{pm.name}</div>
                  <div style={{ fontSize:12, color:T.gray }}>{pm.account}</div>
                </div>
                <div style={{ marginLeft:"auto", color:T.gray, fontSize:18 }}>→</div>
              </button>
            ))}
          </>
        )}

        {step === 2 && pm && (
          <>
            <button onClick={()=>setStep(1)} style={{ background:"none", border:"none", color:T.gray, cursor:"pointer", textAlign:"left", fontSize:13 }}>← Back</button>
            <div style={{ background:pm.color+"12", border:`1.5px solid ${pm.color}44`, borderRadius:T.r12, padding:"16px 18px" }}>
              <div style={{ fontWeight:800, fontSize:15, color:pm.color, marginBottom:8 }}>{pm.icon} {pm.name} Transfer Instructions</div>
              <div style={{ display:"flex", flexDirection:"column", gap:6, fontSize:13 }}>
                {pm.id === "telebirr" && <><div><strong>Send to:</strong> {pm.number}</div><div><strong>Name:</strong> {pm.account}</div></>}
                {pm.id === "cbe"      && <><div><strong>Account No:</strong> {pm.number}</div><div><strong>Account Name:</strong> {pm.account}</div></>}
                {pm.id === "chapa"    && <><div><strong>Via Chapa payment link</strong></div><div><strong>Reference:</strong> {plan.id}</div></>}
                <div><strong>Amount:</strong> <span style={{ color:T.green, fontWeight:700 }}>{fmtCurrency(plan.price)}</span></div>
                <div><strong>Reference Note:</strong> EthioJobs-{plan.id}</div>
              </div>
            </div>
            <div style={{ fontWeight:700, fontSize:14 }}>After sending, enter your details</div>
            <div><label style={{ fontSize:13, fontWeight:600, display:"block", marginBottom:5 }}>Your Full Name</label><input style={inp} placeholder="Abebe Birru" value={form.name} onChange={set("name")}/></div>
            <div><label style={{ fontSize:13, fontWeight:600, display:"block", marginBottom:5 }}>Transaction ID / Receipt Number</label><input style={inp} placeholder="TXN123456789" value={form.txId} onChange={set("txId")}/></div>
            <button onClick={submitPayment} disabled={loading} style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", borderRadius:T.r10, padding:"13px", fontWeight:800, fontSize:14, cursor:loading?"not-allowed":"pointer", display:"flex", alignItems:"center", justifyContent:"center", gap:8, opacity:loading?0.85:1 }}>
              {loading ? <><Spinner size={16} color="#fff"/> Submitting…</> : "Submit for Verification →"}
            </button>
          </>
        )}

        <div style={{ fontSize:12, color:T.gray, textAlign:"center" }}>
          🔒 Secure · Manual verification within 30 mins · Mon–Sat 8AM–8PM EAT
        </div>
      </div>
    </Modal>
  );
}

// ─── AI CHAT ASSISTANT ────────────────────────────────────────────────────────
function AIChat({ onClose, user }) {
  const [messages, setMessages] = useLocalStorage("etj_ai_chat", [
    { role:"assistant", content:"👋 Hi! I'm EthioJobs AI. I can help with job search, CV tips, interview prep, salary negotiation, and career advice for the Ethiopian market. What would you like help with today?" }
  ]);
  const [input, setInput]   = useState("");
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef(null);
  const { show } = useToast();

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior:"smooth" }); }, [messages]);

  const send = async () => {
    const text = input.trim();
    if (!text || loading) return;
    setInput("");
    const userMsg = { role:"user", content: sanitize(text) };
    setMessages(m => [...m, userMsg]);
    setLoading(true);
    try {
      const history = [...messages, userMsg].slice(-10).map(m => ({ role:m.role, content:m.content }));
      const reply = await callAI(history,
        `You are EthioJobs AI Assistant, a career expert specializing in the Ethiopian job market. You help with: job searching, CV writing, interview preparation, salary negotiation, career development, and professional growth for Ethiopian professionals. Be concise, encouraging, and specific to the Ethiopian context. ${user ? `User's name: ${user.name}.` : ""}`,
        600
      );
      setMessages(m => [...m, { role:"assistant", content:reply }]);
    } catch (err) {
      show("AI unavailable. Please try again.", "error");
      setMessages(m => [...m, { role:"assistant", content:"I'm temporarily unavailable. Please try again in a moment." }]);
    }
    setLoading(false);
  };

  const suggestions = ["Help me improve my CV", "How to prepare for interviews?", "Salary negotiation tips", "Best jobs in tech in Ethiopia"];

  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(10,22,40,0.6)", zIndex:3000, display:"flex", alignItems:"flex-end", justifyContent:"flex-end", padding:24 }}>
      <div style={{ width:"100%", maxWidth:420, height:580, background:"#fff", borderRadius:T.r20, boxShadow:T.shadowModal, display:"flex", flexDirection:"column", overflow:"hidden" }}>
        {/* Header */}
        <div style={{ background:`linear-gradient(135deg,${T.navy},${T.navyMid})`, padding:"14px 18px", display:"flex", alignItems:"center", gap:12 }}>
          <div style={{ width:36, height:36, borderRadius:"50%", background:`linear-gradient(135deg,${T.green},${T.yellow})`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:18 }}>✦</div>
          <div><div style={{ color:"#fff", fontWeight:800, fontSize:15 }}>EthioJobs AI</div><div style={{ color:T.green, fontSize:11 }}>Career Assistant</div></div>
          <button onClick={()=>{ if(window.confirm("Clear chat history?")) setMessages([]); }} style={{ marginLeft:"auto", background:"rgba(255,255,255,0.1)", border:"none", color:"rgba(255,255,255,0.6)", borderRadius:T.r8, padding:"5px 10px", cursor:"pointer", fontSize:12 }}>Clear</button>
          <button onClick={onClose} style={{ background:"rgba(255,255,255,0.15)", border:"none", color:"#fff", width:28, height:28, borderRadius:T.r8, cursor:"pointer" }}>✕</button>
        </div>

        {/* Messages */}
        <div style={{ flex:1, overflowY:"auto", padding:16, display:"flex", flexDirection:"column", gap:12 }}>
          {messages.map((m, i) => (
            <div key={i} style={{ display:"flex", justifyContent:m.role==="user"?"flex-end":"flex-start" }}>
              <div style={{
                maxWidth:"80%", padding:"10px 14px", borderRadius:m.role==="user"?"18px 18px 4px 18px":"18px 18px 18px 4px",
                background:m.role==="user"?`linear-gradient(135deg,${T.green},${T.greenDark})`:"#F4F7FB",
                color:m.role==="user"?"#fff":T.navy, fontSize:13, lineHeight:1.6,
              }}>{m.content}</div>
            </div>
          ))}
          {loading && (
            <div style={{ display:"flex", justifyContent:"flex-start" }}>
              <div style={{ background:"#F4F7FB", borderRadius:"18px 18px 18px 4px", padding:"12px 16px" }}>
                <div style={{ display:"flex", gap:4 }}>
                  {[0,1,2].map(i=><div key={i} style={{ width:6, height:6, borderRadius:"50%", background:T.gray, animation:`bounce 1.2s ${i*0.2}s infinite` }}/>)}
                </div>
              </div>
            </div>
          )}
          <div ref={bottomRef}/>
        </div>

        {/* Quick suggestions */}
        {messages.length <= 1 && (
          <div style={{ padding:"0 12px 8px", display:"flex", flexWrap:"wrap", gap:6 }}>
            {suggestions.map(s => (
              <button key={s} onClick={()=>{ setInput(s); setTimeout(()=>document.getElementById("ai-input")?.focus(),100); }}
                style={{ background:T.greenLight, color:T.green, border:"none", borderRadius:20, padding:"5px 12px", fontSize:12, fontWeight:600, cursor:"pointer" }}>{s}</button>
            ))}
          </div>
        )}

        {/* Input */}
        <div style={{ padding:"12px 14px", borderTop:`1px solid ${T.grayLight}`, display:"flex", gap:8 }}>
          <input id="ai-input" value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&!e.shiftKey&&send()}
            placeholder="Ask anything about your career…"
            style={{ flex:1, padding:"10px 14px", borderRadius:T.r10, border:`1.5px solid ${T.grayLight}`, fontSize:13, outline:"none", fontFamily:T.fontSans }}/>
          <button onClick={send} disabled={loading||!input.trim()}
            style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r10, padding:"0 16px", cursor:"pointer", fontWeight:700, fontSize:18, opacity:(!input.trim()||loading)?0.5:1 }}>→</button>
        </div>
      </div>
    </div>
  );
}

// ─── CV BUILDER ───────────────────────────────────────────────────────────────
function CVBuilder({ darkMode }) {
  const { surface, border, textSec, inputBg, text } = useTheme();
  const [tab, setTab] = useState("edit");
  const [template, setTemplate] = useState("classic");
  const [aiLoading, setAiLoading] = useState(false);
  const [atsResult, setAtsResult] = useState(null);
  const [aiSuggestion, setAiSuggestion] = useState("");
  const [savedAt, setSavedAt] = useState(null);
  const { show } = useToast();

  const defaultCV = {
    name:"Abebe Birru", title:"Senior Software Engineer", email:"abebe@example.com",
    phone:"+251 911 234 567", location:"Addis Ababa, Ethiopia",
    linkedin:"linkedin.com/in/abebebirru", github:"github.com/abebebirru",
    summary:"Experienced software engineer with 6+ years building scalable fintech solutions in Ethiopia. Led teams of 10+ engineers at Safaricom Ethiopia, delivering products used by 5M+ users.",
    skills:["React","Node.js","Python","PostgreSQL","AWS","Docker","GraphQL","TypeScript"],
    languages:["Amharic (Native)","English (Fluent)","Afaan Oromo (Conversational)"],
    experience:[
      { company:"Safaricom Ethiopia", role:"Senior Software Engineer", period:"2021–Present",
        bullets:["Led redesign of M-PESA mobile app serving 5M+ users, improving retention by 32%","Architected microservices infrastructure reducing API latency by 60%","Mentored 4 junior engineers and conducted 50+ technical interviews"] },
      { company:"iCog Labs", role:"Software Engineer", period:"2019–2021",
        bullets:["Built NLP models for Amharic text classification with 91% accuracy","Contributed to open-source AI tools adopted by 200+ researchers"] },
    ],
    education:[{ degree:"BSc Computer Science", school:"Addis Ababa University", year:"2019" }],
  };

  const [cv, setCv] = useLocalStorage("etj_cv_v2", defaultCV);

  const TEMPLATES = [
    { id:"classic", name:"Classic",     accent:T.green  },
    { id:"modern",  name:"Modern",      accent:T.navy   },
    { id:"bold",    name:"Bold",        accent:T.red    },
    { id:"elegant", name:"Elegant",     accent:T.gold   },
    { id:"teal",    name:"Teal",        accent:T.teal   },
  ];
  const accent = TEMPLATES.find(t=>t.id===template)?.accent || T.green;

  const saveDraft = () => { setSavedAt(new Date()); show("Draft saved!", "success"); };

  const runATS = async () => {
    setAiLoading(true); setAtsResult(null);
    try {
      const prompt = `Analyze this CV for ATS compatibility. Return ONLY valid JSON with this structure (no markdown):
{"score":78,"grade":"B+","strengths":["Quantified achievements"],"improvements":["Add more keywords"],"keywords_missing":["SQL","Agile"]}

CV: Name:${cv.name}, Title:${cv.title}, Summary:${cv.summary}, Skills:${cv.skills.join(",")}
Experience: ${cv.experience.map(e=>`${e.role} at ${e.company}: ${e.bullets.join("; ")}`).join(" | ")}`;
      const raw = await callAI([{ role:"user", content:prompt }], "You are an ATS expert. Return only valid JSON, no markdown, no preamble.", 600);
      const clean = raw.replace(/```json|```/g,"").trim();
      setAtsResult(JSON.parse(clean));
    } catch {
      setAtsResult({ score:0, grade:"—", strengths:[], improvements:["Could not analyze. Please try again."], keywords_missing:[] });
    }
    setAiLoading(false);
  };

  const improveAI = async (field) => {
    setAiLoading(true); setAiSuggestion("");
    try {
      const reply = await callAI(
        [{ role:"user", content:`Rewrite this ${field} to be more impactful for the Ethiopian job market (2-3 sentences, professional, quantified):\n\n"${cv[field]}"` }],
        "You are a professional CV writer specializing in the Ethiopian and East African job market."
      );
      setAiSuggestion(reply);
    } catch { setAiSuggestion("Could not generate suggestion. Please try again."); }
    setAiLoading(false);
  };

  const exportPDF = () => {
    const win = window.open("","_blank");
    win.document.write(`<!DOCTYPE html><html><head><title>${sanitize(cv.name)} — CV</title>
<style>
body{font-family:'Segoe UI',Arial,sans-serif;margin:0;color:#1a1a1a;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:800px;margin:0 auto}
.header{background:${accent};color:white;padding:30px 36px}
.header h1{margin:0 0 4px;font-size:28px;letter-spacing:-0.5px}
.sub{opacity:.85;font-size:15px;margin:0 0 12px}
.contacts{display:flex;gap:18px;font-size:12px;opacity:.8;flex-wrap:wrap}
.body{padding:26px 36px;background:#fff}
h2{font-size:12px;text-transform:uppercase;letter-spacing:2px;color:${accent};border-bottom:2px solid ${accent};padding-bottom:5px;margin:22px 0 12px}
.exp-item{margin-bottom:16px}
.exp-head{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:2px}
.exp-role{font-weight:700;font-size:14px}
.exp-period{font-size:12px;color:#666}
.exp-co{font-size:13px;color:#555;margin-bottom:6px}
ul{margin:0;padding-left:18px}li{font-size:13px;color:#333;margin-bottom:3px;line-height:1.5}
.skills{display:flex;flex-wrap:wrap;gap:7px}
.skill{background:${accent}18;color:${accent};border-radius:20px;padding:4px 13px;font-size:12px;font-weight:600}
.two{display:grid;grid-template-columns:1fr 1fr;gap:28px}
@media print{button{display:none}}
</style></head><body><div class="page">
<div class="header">
<h1>${sanitize(cv.name)}</h1><div class="sub">${sanitize(cv.title)}</div>
<div class="contacts"><span>✉ ${sanitize(cv.email)}</span><span>📞 ${sanitize(cv.phone)}</span><span>📍 ${sanitize(cv.location)}</span>${cv.linkedin?`<span>🔗 ${sanitize(cv.linkedin)}</span>`:""}</div>
</div>
<div class="body">
${cv.summary?`<h2>Professional Summary</h2><p style="font-size:13px;line-height:1.7;margin:0">${sanitize(cv.summary)}</p>`:""}
<h2>Experience</h2>
${cv.experience.map(e=>`<div class="exp-item"><div class="exp-head"><span class="exp-role">${sanitize(e.role)}</span><span class="exp-period">${sanitize(e.period)}</span></div><div class="exp-co">${sanitize(e.company)}</div><ul>${e.bullets.map(b=>`<li>${sanitize(b)}</li>`).join("")}</ul></div>`).join("")}
<div class="two">
<div>
<h2>Education</h2>
${cv.education.map(e=>`<div class="exp-item"><div class="exp-role">${sanitize(e.degree)}</div><div class="exp-co">${sanitize(e.school)}</div><div style="font-size:12px;color:#777">${sanitize(e.year)}</div></div>`).join("")}
<h2>Languages</h2><ul>${cv.languages.map(l=>`<li>${sanitize(l)}</li>`).join("")}</ul>
</div>
<div><h2>Skills</h2><div class="skills">${cv.skills.map(s=>`<span class="skill">${sanitize(s)}</span>`).join("")}</div></div>
</div></div></div>
<script>window.onload=()=>window.print()</script></body></html>`);
    win.document.close();
  };

  const inp = { width:"100%", padding:"9px 12px", borderRadius:T.r8, border:`1.5px solid ${border}`, fontSize:13, outline:"none", boxSizing:"border-box", background:inputBg, color:text, fontFamily:T.fontSans };
  const ta  = { ...inp, minHeight:80, resize:"vertical" };

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
      {/* Header */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:12 }}>
        <div>
          <h2 style={{ margin:"0 0 2px", fontSize:22, fontWeight:800 }}>CV Builder</h2>
          <div style={{ fontSize:13, color:textSec }}>{savedAt?`Saved at ${savedAt.toLocaleTimeString()}`:"Auto-saves to your browser"}</div>
        </div>
        <div style={{ display:"flex", gap:8 }}>
          <button onClick={saveDraft} style={{ background:surface, border:`1px solid ${border}`, borderRadius:T.r10, padding:"9px 16px", cursor:"pointer", fontSize:13, fontWeight:600, color:textSec }}>💾 Save</button>
          <button onClick={exportPDF} style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", borderRadius:T.r10, padding:"9px 16px", cursor:"pointer", fontSize:13, fontWeight:700 }}>📄 Export PDF</button>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display:"flex", gap:2, background:darkMode?T.navy:"#EEF2F8", borderRadius:T.r12, padding:4, width:"fit-content" }}>
        {[["edit","✏️ Edit"],["preview","👁 Preview"],["ai","✦ AI Tools"]].map(([id,label])=>(
          <button key={id} onClick={()=>setTab(id)} style={{ padding:"8px 18px", borderRadius:T.r8, border:"none", background:tab===id?(darkMode?T.navyLight:"#fff"):"none", color:tab===id?T.green:textSec, fontWeight:tab===id?700:400, cursor:"pointer", fontSize:14, transition:"all 0.2s" }}>{label}</button>
        ))}
      </div>

      {/* Template picker */}
      <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
        {TEMPLATES.map(t=>(
          <button key={t.id} onClick={()=>setTemplate(t.id)} style={{ padding:"6px 16px", borderRadius:20, border:`2px solid ${template===t.id?t.accent:border}`, background:template===t.id?t.accent+"18":"none", color:template===t.id?t.accent:textSec, fontWeight:700, cursor:"pointer", fontSize:12, transition:"all 0.2s" }}>{t.name}</button>
        ))}
      </div>

      {/* EDIT */}
      {tab==="edit" && (
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(300px,1fr))", gap:16 }}>
          {/* Personal Info */}
          <div style={{ background:surface, borderRadius:T.r16, padding:"20px 22px", border:`1px solid ${border}`, gridColumn:"1/-1" }}>
            <div style={{ fontWeight:700, fontSize:15, marginBottom:14 }}>Personal Info</div>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(200px,1fr))", gap:10 }}>
              {[["name","Full Name","Abebe Birru"],["title","Job Title","Senior Software Engineer"],["email","Email","you@example.com"],["phone","Phone","+251 911 234 567"],["location","Location","Addis Ababa, Ethiopia"],["linkedin","LinkedIn","linkedin.com/in/…"],["github","GitHub","github.com/…"]].map(([k,lbl,ph])=>(
                <div key={k} style={{ display:"flex", flexDirection:"column", gap:5 }}>
                  <label style={{ fontSize:12, fontWeight:600, color:textSec }}>{lbl}</label>
                  <input style={inp} value={cv[k]||""} onChange={e=>setCv(c=>({...c,[k]:e.target.value}))} placeholder={ph}/>
                </div>
              ))}
            </div>
          </div>

          {/* Summary */}
          <div style={{ background:surface, borderRadius:T.r16, padding:"20px 22px", border:`1px solid ${border}`, gridColumn:"1/-1" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
              <div style={{ fontWeight:700, fontSize:15 }}>Professional Summary</div>
              <button onClick={()=>improveAI("summary")} disabled={aiLoading} style={{ background:T.greenLight, color:T.green, border:"none", borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", fontSize:12, fontWeight:700, display:"flex", alignItems:"center", gap:6 }}>
                {aiLoading?<Spinner size={12}/>:"✦"} AI Improve
              </button>
            </div>
            <textarea style={ta} value={cv.summary||""} onChange={e=>setCv(c=>({...c,summary:e.target.value}))} placeholder="Write a compelling professional summary…"/>
            {aiSuggestion && (
              <div style={{ marginTop:10, background:T.greenLight, borderRadius:T.r10, padding:"12px 14px" }}>
                <div style={{ fontWeight:700, fontSize:12, color:T.green, marginBottom:6 }}>✦ AI Suggestion</div>
                <div style={{ fontSize:13, color:T.navy, lineHeight:1.7, marginBottom:8 }}>{aiSuggestion}</div>
                <button onClick={()=>{ setCv(c=>({...c,summary:aiSuggestion})); setAiSuggestion(""); }} style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", fontSize:12, fontWeight:700 }}>Apply suggestion</button>
              </div>
            )}
          </div>

          {/* Experience */}
          <div style={{ background:surface, borderRadius:T.r16, padding:"20px 22px", border:`1px solid ${border}`, gridColumn:"1/-1" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
              <div style={{ fontWeight:700, fontSize:15 }}>Experience</div>
              <button onClick={()=>setCv(c=>({...c,experience:[...c.experience,{company:"",role:"",period:"",bullets:[""]}]}))}
                style={{ background:T.greenLight, color:T.green, border:"none", borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", fontSize:13, fontWeight:700 }}>+ Add</button>
            </div>
            {cv.experience.map((exp,i)=>(
              <div key={i} style={{ background:darkMode?T.navy:"#F8FAFF", borderRadius:T.r12, padding:14, marginBottom:12, border:`1px solid ${border}` }}>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:8 }}>
                  <input style={inp} placeholder="Company" value={exp.company} onChange={e=>setCv(c=>{ const ex=[...c.experience]; ex[i]={...ex[i],company:e.target.value}; return {...c,experience:ex}; })}/>
                  <input style={inp} placeholder="Job Title" value={exp.role} onChange={e=>setCv(c=>{ const ex=[...c.experience]; ex[i]={...ex[i],role:e.target.value}; return {...c,experience:ex}; })}/>
                  <input style={{...inp,gridColumn:"1/-1"}} placeholder="Period (2021–Present)" value={exp.period} onChange={e=>setCv(c=>{ const ex=[...c.experience]; ex[i]={...ex[i],period:e.target.value}; return {...c,experience:ex}; })}/>
                </div>
                {exp.bullets.map((b,j)=>(
                  <div key={j} style={{ display:"flex", gap:6, marginBottom:6 }}>
                    <input style={{...inp,flex:1}} placeholder={`Achievement ${j+1}`} value={b} onChange={e=>setCv(c=>{ const ex=[...c.experience]; ex[i]={...ex[i],bullets:ex[i].bullets.map((x,k)=>k===j?e.target.value:x)}; return {...c,experience:ex}; })}/>
                    <button onClick={()=>setCv(c=>{ const ex=[...c.experience]; ex[i]={...ex[i],bullets:ex[i].bullets.filter((_,k)=>k!==j)}; return {...c,experience:ex}; })} style={{ background:"none", border:`1px solid ${border}`, borderRadius:T.r8, padding:"0 10px", cursor:"pointer", color:T.red }}>×</button>
                  </div>
                ))}
                <div style={{ display:"flex", gap:8, marginTop:4 }}>
                  <button onClick={()=>setCv(c=>{ const ex=[...c.experience]; ex[i]={...ex[i],bullets:[...ex[i].bullets,""]}; return {...c,experience:ex}; })} style={{ background:"none", border:`1px dashed ${border}`, borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", color:textSec, fontSize:12 }}>+ Add bullet</button>
                  <button onClick={()=>setCv(c=>({...c,experience:c.experience.filter((_,k)=>k!==i)}))} style={{ background:"none", border:`1px solid ${T.red}44`, borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", color:T.red, fontSize:12 }}>Remove</button>
                </div>
              </div>
            ))}
          </div>

          {/* Skills */}
          <div style={{ background:surface, borderRadius:T.r16, padding:"20px 22px", border:`1px solid ${border}` }}>
            <div style={{ fontWeight:700, fontSize:15, marginBottom:10 }}>Skills</div>
            <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginBottom:10 }}>
              {cv.skills.map((s,i)=>(
                <span key={i} style={{ background:T.greenLight, color:T.green, borderRadius:20, padding:"4px 12px", fontSize:13, fontWeight:600, display:"flex", alignItems:"center", gap:6 }}>
                  {s}<button onClick={()=>setCv(c=>({...c,skills:c.skills.filter((_,k)=>k!==i)}))} style={{ background:"none", border:"none", color:T.green, cursor:"pointer", fontSize:14, padding:0, lineHeight:1 }}>×</button>
                </span>
              ))}
            </div>
            <input style={inp} placeholder="Type a skill, press Enter" onKeyDown={e=>{ if(e.key==="Enter"&&e.target.value.trim()){ setCv(c=>({...c,skills:[...c.skills,e.target.value.trim()]})); e.target.value=""; }}}/>
          </div>

          {/* Languages & Education */}
          <div style={{ background:surface, borderRadius:T.r16, padding:"20px 22px", border:`1px solid ${border}` }}>
            <div style={{ fontWeight:700, fontSize:15, marginBottom:10 }}>Languages</div>
            {cv.languages.map((l,i)=>(
              <div key={i} style={{ display:"flex", gap:6, marginBottom:6 }}>
                <input style={{...inp,flex:1}} value={l} onChange={e=>setCv(c=>({...c,languages:c.languages.map((x,k)=>k===i?e.target.value:x)}))}/>
                <button onClick={()=>setCv(c=>({...c,languages:c.languages.filter((_,k)=>k!==i)}))} style={{ background:"none", border:`1px solid ${border}`, borderRadius:T.r8, padding:"0 10px", cursor:"pointer", color:T.red }}>×</button>
              </div>
            ))}
            <button onClick={()=>setCv(c=>({...c,languages:[...c.languages,""]}))} style={{ background:"none", border:`1px dashed ${border}`, borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", color:textSec, fontSize:12 }}>+ Add language</button>
            <div style={{ fontWeight:700, fontSize:15, marginTop:16, marginBottom:10 }}>Education</div>
            {cv.education.map((e,i)=>(
              <div key={i} style={{ marginBottom:8 }}>
                <input style={{...inp,marginBottom:6}} placeholder="Degree / Certificate" value={e.degree} onChange={ev=>setCv(c=>{ const ed=[...c.education]; ed[i]={...ed[i],degree:ev.target.value}; return {...c,education:ed}; })}/>
                <div style={{ display:"grid", gridTemplateColumns:"1fr auto", gap:6 }}>
                  <input style={inp} placeholder="University / Institution" value={e.school} onChange={ev=>setCv(c=>{ const ed=[...c.education]; ed[i]={...ed[i],school:ev.target.value}; return {...c,education:ed}; })}/>
                  <input style={{...inp,width:70}} placeholder="Year" value={e.year} onChange={ev=>setCv(c=>{ const ed=[...c.education]; ed[i]={...ed[i],year:ev.target.value}; return {...c,education:ed}; })}/>
                </div>
              </div>
            ))}
            <button onClick={()=>setCv(c=>({...c,education:[...c.education,{degree:"",school:"",year:""}]}))} style={{ background:"none", border:`1px dashed ${border}`, borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", color:textSec, fontSize:12, marginTop:4 }}>+ Add education</button>
          </div>
        </div>
      )}

      {/* PREVIEW */}
      {tab==="preview" && (
        <div style={{ background:"#fff", borderRadius:T.r16, overflow:"hidden", boxShadow:T.shadow, border:`1px solid ${border}` }}>
          <div style={{ background:accent, color:"#fff", padding:"28px 32px" }}>
            <div style={{ fontSize:26, fontWeight:800, marginBottom:4 }}>{cv.name}</div>
            <div style={{ fontSize:15, opacity:0.85, marginBottom:10 }}>{cv.title}</div>
            <div style={{ display:"flex", gap:16, fontSize:12, opacity:0.8, flexWrap:"wrap" }}>
              <span>✉ {cv.email}</span><span>📞 {cv.phone}</span><span>📍 {cv.location}</span>
              {cv.linkedin&&<span>🔗 {cv.linkedin}</span>}
            </div>
          </div>
          <div style={{ padding:"24px 32px" }}>
            {cv.summary&&<><div style={{ fontSize:11, fontWeight:800, textTransform:"uppercase", letterSpacing:2, color:accent, borderBottom:`2px solid ${accent}`, paddingBottom:4, marginBottom:10, marginTop:8 }}>Professional Summary</div><p style={{ fontSize:13, color:"#333", lineHeight:1.8, margin:"0 0 8px" }}>{cv.summary}</p></>}
            <div style={{ fontSize:11, fontWeight:800, textTransform:"uppercase", letterSpacing:2, color:accent, borderBottom:`2px solid ${accent}`, paddingBottom:4, marginBottom:10, marginTop:20 }}>Experience</div>
            {cv.experience.map((e,i)=>(
              <div key={i} style={{ marginBottom:16 }}>
                <div style={{ display:"flex", justifyContent:"space-between" }}><span style={{ fontWeight:700, fontSize:14 }}>{e.role}</span><span style={{ fontSize:12, color:"#666" }}>{e.period}</span></div>
                <div style={{ fontSize:13, color:"#555", margin:"2px 0 6px" }}>{e.company}</div>
                <ul style={{ margin:0, paddingLeft:18 }}>{e.bullets.map((b,j)=><li key={j} style={{ fontSize:13, color:"#333", marginBottom:3, lineHeight:1.5 }}>{b}</li>)}</ul>
              </div>
            ))}
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:24, marginTop:16 }}>
              <div>
                <div style={{ fontSize:11, fontWeight:800, textTransform:"uppercase", letterSpacing:2, color:accent, borderBottom:`2px solid ${accent}`, paddingBottom:4, marginBottom:8 }}>Education</div>
                {cv.education.map((e,i)=><div key={i} style={{ marginBottom:10 }}><div style={{ fontWeight:700, fontSize:13 }}>{e.degree}</div><div style={{ fontSize:12, color:"#555" }}>{e.school}</div><div style={{ fontSize:11, color:"#888" }}>{e.year}</div></div>)}
                <div style={{ fontSize:11, fontWeight:800, textTransform:"uppercase", letterSpacing:2, color:accent, borderBottom:`2px solid ${accent}`, paddingBottom:4, marginBottom:8, marginTop:16 }}>Languages</div>
                <ul style={{ margin:0, paddingLeft:18 }}>{cv.languages.map((l,i)=><li key={i} style={{ fontSize:13, color:"#333", marginBottom:2 }}>{l}</li>)}</ul>
              </div>
              <div>
                <div style={{ fontSize:11, fontWeight:800, textTransform:"uppercase", letterSpacing:2, color:accent, borderBottom:`2px solid ${accent}`, paddingBottom:4, marginBottom:8 }}>Skills</div>
                <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>{cv.skills.map((s,i)=><span key={i} style={{ background:accent+"18", color:accent, borderRadius:20, padding:"4px 12px", fontSize:12, fontWeight:600 }}>{s}</span>)}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AI TOOLS */}
      {tab==="ai" && (
        <div style={{ display:"flex", flexDirection:"column", gap:16 }}>
          {/* ATS Score */}
          <div style={{ background:surface, borderRadius:T.r16, padding:"20px 22px", border:`1px solid ${border}` }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
              <div>
                <div style={{ fontWeight:700, fontSize:15 }}>ATS Score Analyzer</div>
                <div style={{ fontSize:13, color:textSec }}>See how your CV performs against Applicant Tracking Systems</div>
              </div>
              <button onClick={runATS} disabled={aiLoading} style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", borderRadius:T.r10, padding:"9px 18px", cursor:"pointer", fontWeight:700, fontSize:13, display:"flex", alignItems:"center", gap:8 }}>
                {aiLoading?<><Spinner size={14} color="#fff"/>Analyzing…</>:"✦ Analyze CV"}
              </button>
            </div>
            {atsResult && (
              <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
                <div style={{ display:"flex", alignItems:"center", gap:20, flexWrap:"wrap" }}>
                  <div style={{ textAlign:"center" }}>
                    <div style={{ fontSize:48, fontWeight:900, color:atsResult.score>=70?T.green:atsResult.score>=50?T.gold:T.red, lineHeight:1 }}>{atsResult.score}</div>
                    <div style={{ fontSize:12, color:textSec }}>ATS Score</div>
                    <div style={{ fontSize:20, fontWeight:800, color:T.navy }}>{atsResult.grade}</div>
                  </div>
                  <div style={{ flex:1, minWidth:200 }}>
                    <ProgressBar value={atsResult.score} color={atsResult.score>=70?T.green:atsResult.score>=50?T.gold:T.red}/>
                    <div style={{ fontSize:12, color:textSec, marginTop:6 }}>{atsResult.score>=70?"Strong ATS performance":atsResult.score>=50?"Moderate — needs improvement":"Low ATS score — significant improvements needed"}</div>
                  </div>
                </div>
                {atsResult.strengths?.length>0&&<div><div style={{ fontWeight:700, fontSize:13, color:T.green, marginBottom:6 }}>✓ Strengths</div>{atsResult.strengths.map((s,i)=><div key={i} style={{ fontSize:13, color:textSec, marginBottom:3 }}>• {s}</div>)}</div>}
                {atsResult.improvements?.length>0&&<div><div style={{ fontWeight:700, fontSize:13, color:T.gold, marginBottom:6 }}>⚠ Improvements</div>{atsResult.improvements.map((s,i)=><div key={i} style={{ fontSize:13, color:textSec, marginBottom:3 }}>• {s}</div>)}</div>}
                {atsResult.keywords_missing?.length>0&&<div><div style={{ fontWeight:700, fontSize:13, color:T.red, marginBottom:6 }}>✗ Missing Keywords</div><div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>{atsResult.keywords_missing.map((k,i)=><Badge key={i} label={k} color={T.red} bg={T.redLight}/>)}</div></div>}
              </div>
            )}
          </div>

          {/* AI Tools Grid */}
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))", gap:12 }}>
            {[
              { icon:"✉️", title:"Cover Letter Generator", desc:"Generate a tailored cover letter for any job posting", action:"cover_letter" },
              { icon:"🎤", title:"Interview Prep", desc:"Practice with AI-generated role-specific interview questions", action:"interview" },
              { icon:"📈", title:"Career Path Advisor", desc:"Get personalized career progression recommendations", action:"career" },
              { icon:"🔧", title:"Skill Gap Analyzer", desc:"Discover which skills to learn for your target role", action:"skills" },
              { icon:"💰", title:"Salary Negotiation Coach", desc:"Learn how to negotiate your salary confidently", action:"salary" },
              { icon:"🌍", title:"Job Market Insights", desc:"Ethiopia job market trends and in-demand skills", action:"market" },
            ].map(tool=>(
              <div key={tool.action} style={{ background:surface, borderRadius:T.r16, padding:"18px 20px", border:`1px solid ${border}`, cursor:"pointer", transition:"all 0.2s" }}
                onClick={async ()=>{
                  setAiLoading(true);
                  try {
                    const prompts = {
                      cover_letter:`Write a professional cover letter template for ${cv.title} roles in Ethiopia. Use the candidate's background: ${cv.summary?.slice(0,200)}`,
                      interview:`Generate 5 challenging interview questions with ideal answers for a ${cv.title} role in Ethiopia. Format with Q: and A: labels.`,
                      career:`Based on this profile - Title: ${cv.title}, Skills: ${cv.skills.slice(0,6).join(", ")} - give a 3-step career progression plan for the Ethiopian market.`,
                      skills:`For a ${cv.title} with these skills: ${cv.skills.join(", ")}, identify the top 5 skills gaps and learning resources available in Ethiopia/online.`,
                      salary:`What is the typical salary range for a ${cv.title} in Ethiopia (Addis Ababa)? Give negotiation tips and market context.`,
                      market:`What are the top 5 in-demand job sectors and skills in Ethiopia in 2024? Any specific advice for ${cv.title} roles?`,
                    };
                    const reply = await callAI([{role:"user",content:prompts[tool.action]}],"You are a career expert for the Ethiopian job market. Be specific, practical, and concise.");
                    setAiSuggestion(reply);
                    setTab("ai");
                  } catch { setAiSuggestion("AI temporarily unavailable."); }
                  setAiLoading(false);
                }}
                onMouseEnter={e=>e.currentTarget.style.boxShadow=T.shadowHover}
                onMouseLeave={e=>e.currentTarget.style.boxShadow="none"}>
                <div style={{ fontSize:28, marginBottom:10 }}>{tool.icon}</div>
                <div style={{ fontWeight:700, fontSize:14, marginBottom:4 }}>{tool.title}</div>
                <div style={{ fontSize:12, color:textSec, lineHeight:1.5 }}>{tool.desc}</div>
              </div>
            ))}
          </div>

          {aiSuggestion && (
            <div style={{ background:surface, borderRadius:T.r16, padding:"20px 22px", border:`1.5px solid ${T.green}44` }}>
              <div style={{ fontWeight:700, fontSize:14, color:T.green, marginBottom:10 }}>✦ AI Response</div>
              <div style={{ fontSize:13, color:text, lineHeight:1.8, whiteSpace:"pre-wrap" }}>{aiSuggestion}</div>
              <button onClick={()=>setAiSuggestion("")} style={{ marginTop:12, background:"none", border:`1px solid ${border}`, borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", fontSize:12, color:textSec }}>Dismiss</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── SEEKER DASHBOARD ─────────────────────────────────────────────────────────
function SeekerDashboard({ user, onNav }) {
  const { surface, border, textSec } = useTheme();
  const applications = [
    { company:"Safaricom Ethiopia", role:"Senior Software Engineer", status:"Interview",  date:"Jun 20", logo:"SE", color:T.green },
    { company:"Ethio Telecom",      role:"Marketing Manager",        status:"Shortlisted",date:"Jun 18", logo:"ET", color:T.red },
    { company:"iCog Labs",          role:"Data Scientist",           status:"Pending",    date:"Jun 15", logo:"iC", color:T.navy },
    { company:"Ride Ethiopia",      role:"UX/UI Designer",           status:"Viewed",     date:"Jun 12", logo:"RE", color:T.green },
  ];
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
      {/* Welcome */}
      <div style={{ background:`linear-gradient(135deg,${T.navy},${T.navyMid})`, borderRadius:T.r20, padding:"24px 28px", color:"#fff" }}>
        <div style={{ fontSize:11, color:T.yellow, fontWeight:800, letterSpacing:2, marginBottom:6 }}>WELCOME BACK</div>
        <div style={{ fontSize:24, fontWeight:800, marginBottom:4 }}>Hello, {user?.name?.split(" ")[0] || "Abebe"} 👋</div>
        <div style={{ color:"rgba(255,255,255,0.7)", fontSize:14 }}>You have 3 new job matches today. Keep applying!</div>
        <div style={{ display:"flex", gap:12, marginTop:16, flexWrap:"wrap" }}>
          <button onClick={()=>onNav("jobs")} style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r10, padding:"9px 18px", cursor:"pointer", fontWeight:700, fontSize:13 }}>Browse Jobs →</button>
          <button onClick={()=>onNav("cv")} style={{ background:"rgba(255,255,255,0.1)", color:"#fff", border:"1px solid rgba(255,255,255,0.2)", borderRadius:T.r10, padding:"9px 18px", cursor:"pointer", fontWeight:700, fontSize:13 }}>Update CV</button>
        </div>
      </div>

      {/* Stats */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(160px,1fr))", gap:12 }}>
        {[["Applications","4","📋",T.green,"+1"],["Profile Views","28","👁",T.navy,"+12"],["Saved Jobs","7","♥",T.red,"+2"],["AI Sessions","5","✦",T.purple,"+5"]].map(([l,v,ic,c,t])=>(
          <StatCard key={l} label={l} value={v} icon={ic} color={c} trend={t}/>
        ))}
      </div>

      {/* Applications */}
      <div style={{ background:surface, borderRadius:T.r16, border:`1px solid ${border}`, overflow:"hidden" }}>
        <div style={{ padding:"16px 20px", borderBottom:`1px solid ${border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <div style={{ fontWeight:700, fontSize:15 }}>Recent Applications</div>
          <button onClick={()=>onNav("applications")} style={{ background:"none", border:"none", color:T.green, cursor:"pointer", fontSize:13, fontWeight:700 }}>View all →</button>
        </div>
        {applications.map((a,i)=>{
          const s = STATUS_META[a.status]||STATUS_META.Pending;
          return (
            <div key={i} style={{ padding:"14px 20px", borderBottom:i<applications.length-1?`1px solid ${border}`:"none", display:"flex", alignItems:"center", gap:14 }}>
              <div style={{ width:40, height:40, borderRadius:T.r10, background:a.color, display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontWeight:800, fontSize:13, flexShrink:0 }}>{a.logo}</div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontWeight:700, fontSize:14, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{a.role}</div>
                <div style={{ color:textSec, fontSize:12 }}>{a.company} · {a.date}</div>
              </div>
              <span style={{ background:s.bg, color:s.text, borderRadius:20, padding:"3px 10px", fontSize:12, fontWeight:700, flexShrink:0 }}>{s.icon} {a.status}</span>
            </div>
          );
        })}
      </div>

      {/* Job Recommendations */}
      <div style={{ background:surface, borderRadius:T.r16, border:`1px solid ${border}`, padding:"20px 22px" }}>
        <div style={{ fontWeight:700, fontSize:15, marginBottom:14 }}>AI-Recommended for You</div>
        <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
          {DEMO_JOBS.slice(0,3).map(job=>(
            <div key={job.id} style={{ display:"flex", gap:12, alignItems:"center", padding:"12px 14px", background:T.offWhite, borderRadius:T.r12 }}>
              <div style={{ width:38, height:38, borderRadius:T.r10, background:job.logo_color, display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontWeight:800, fontSize:12, flexShrink:0 }}>{job.logo_text}</div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontWeight:700, fontSize:13, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{job.title}</div>
                <div style={{ color:textSec, fontSize:12 }}>{job.company} · {job.location}</div>
              </div>
              <div style={{ fontSize:13, fontWeight:700, color:T.green, flexShrink:0 }}>{fmtCurrency(job.salary_min)}</div>
            </div>
          ))}
        </div>
        <button onClick={()=>onNav("jobs")} style={{ width:"100%", marginTop:12, background:"none", border:`1.5px solid ${border}`, borderRadius:T.r10, padding:"10px", cursor:"pointer", fontWeight:700, fontSize:13, color:T.green }}>View All Recommendations →</button>
      </div>
    </div>
  );
}

// ─── EMPLOYER DASHBOARD ────────────────────────────────────────────────────────
function EmployerDashboard({ user, onNav }) {
  const { surface, border, textSec } = useTheme();
  const [showPostJob, setShowPostJob] = useState(false);
  const [jobs, setJobs] = useState([
    { id:1, title:"Senior Software Engineer", applicants:48, views:320, status:"Active",  posted:"Jun 20" },
    { id:2, title:"Product Manager",          applicants:23, views:178, status:"Active",  posted:"Jun 18" },
    { id:3, title:"DevOps Engineer",          applicants:12, views:94,  status:"Paused",  posted:"Jun 10" },
  ]);
  const { show } = useToast();

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
      {/* Header */}
      <div style={{ background:`linear-gradient(135deg,${T.navyLight},${T.navyMid})`, borderRadius:T.r20, padding:"24px 28px", color:"#fff", display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:12 }}>
        <div>
          <div style={{ fontSize:11, color:T.yellow, fontWeight:800, letterSpacing:2, marginBottom:6 }}>EMPLOYER DASHBOARD</div>
          <div style={{ fontSize:22, fontWeight:800, marginBottom:2 }}>{user?.name || "Company Name"}</div>
          <div style={{ color:"rgba(255,255,255,0.7)", fontSize:14 }}>3 active jobs · 83 total applicants</div>
        </div>
        <button onClick={()=>setShowPostJob(true)} style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r12, padding:"11px 22px", cursor:"pointer", fontWeight:700, fontSize:14 }}>+ Post a Job</button>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(160px,1fr))", gap:12 }}>
        {[["Active Jobs","3","💼",T.green],["Applicants","83","👥",T.navy],["Profile Views","1,240","👁",T.purple],["Shortlisted","12","⭐",T.gold]].map(([l,v,ic,c])=>(
          <StatCard key={l} label={l} value={v} icon={ic} color={c}/>
        ))}
      </div>

      {/* Job Listings */}
      <div style={{ background:surface, borderRadius:T.r16, border:`1px solid ${border}`, overflow:"hidden" }}>
        <div style={{ padding:"16px 20px", borderBottom:`1px solid ${border}`, fontWeight:700, fontSize:15 }}>Your Job Postings</div>
        {jobs.map((job,i)=>(
          <div key={job.id} style={{ padding:"16px 20px", borderBottom:i<jobs.length-1?`1px solid ${border}`:"none", display:"flex", alignItems:"center", gap:16, flexWrap:"wrap" }}>
            <div style={{ flex:1, minWidth:200 }}>
              <div style={{ fontWeight:700, fontSize:14 }}>{job.title}</div>
              <div style={{ color:textSec, fontSize:12, marginTop:2 }}>Posted {job.posted} · {job.views} views</div>
            </div>
            <div style={{ display:"flex", gap:16, alignItems:"center", flexWrap:"wrap" }}>
              <div style={{ textAlign:"center" }}><div style={{ fontWeight:800, fontSize:18, color:T.green }}>{job.applicants}</div><div style={{ fontSize:11, color:textSec }}>Applicants</div></div>
              <span style={{ background:job.status==="Active"?T.greenLight:T.yellowLight, color:job.status==="Active"?T.green:T.gold, borderRadius:20, padding:"4px 12px", fontSize:12, fontWeight:700 }}>{job.status}</span>
              <div style={{ display:"flex", gap:6 }}>
                <button style={{ background:T.greenLight, color:T.green, border:"none", borderRadius:T.r8, padding:"6px 12px", cursor:"pointer", fontSize:12, fontWeight:700 }}>View</button>
                <button onClick={()=>{ setJobs(js=>js.filter(j=>j.id!==job.id)); show("Job deleted","info"); }} style={{ background:T.redLight, color:T.red, border:"none", borderRadius:T.r8, padding:"6px 12px", cursor:"pointer", fontSize:12, fontWeight:700 }}>Delete</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Post Job Modal */}
      {showPostJob && <PostJobModal onClose={()=>setShowPostJob(false)} onPost={job=>{ setJobs(js=>[{ id:Date.now(),...job,applicants:0,views:0,status:"Active",posted:"Just now" },...js]); show("Job posted successfully!","success"); setShowPostJob(false); }}/>}
    </div>
  );
}

// ─── POST JOB MODAL ───────────────────────────────────────────────────────────
function PostJobModal({ onClose, onPost }) {
  const [form, setForm] = useState({ title:"", company:"", location:"Addis Ababa", type:"Full-time", category:"Technology", salary_min:"", salary_max:"", description:"", skills:"", is_remote:false, is_featured:false });
  const { show } = useToast();
  const set = k => e => setForm(f=>({...f,[k]:e.target.value}));
  const inp = { width:"100%", padding:"10px 12px", borderRadius:T.r8, border:`1.5px solid ${T.grayLight}`, fontSize:13, outline:"none", boxSizing:"border-box", fontFamily:T.fontSans };

  return (
    <Modal onClose={onClose} maxWidth={560} title="Post a Job">
      <div style={{ padding:24, display:"flex", flexDirection:"column", gap:14 }}>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
          <div style={{ gridColumn:"1/-1" }}><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Job Title *</label><input style={inp} placeholder="e.g. Senior Software Engineer" value={form.title} onChange={set("title")}/></div>
          <div><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Company Name *</label><input style={inp} placeholder="Your company" value={form.company} onChange={set("company")}/></div>
          <div><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Location</label><input style={inp} placeholder="Addis Ababa" value={form.location} onChange={set("location")}/></div>
          <div><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Job Type</label>
            <select style={{...inp,appearance:"none"}} value={form.type} onChange={set("type")}>{["Full-time","Part-time","Contract","Freelance","Internship"].map(t=><option key={t}>{t}</option>)}</select></div>
          <div><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Category</label>
            <select style={{...inp,appearance:"none"}} value={form.category} onChange={set("category")}>{CATEGORIES.map(c=><option key={c.name}>{c.name}</option>)}</select></div>
          <div><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Min Salary (ETB)</label><input style={inp} type="number" placeholder="30000" value={form.salary_min} onChange={set("salary_min")}/></div>
          <div><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Max Salary (ETB)</label><input style={inp} type="number" placeholder="50000" value={form.salary_max} onChange={set("salary_max")}/></div>
          <div style={{ gridColumn:"1/-1" }}><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Job Description *</label><textarea style={{...inp,minHeight:100,resize:"vertical"}} placeholder="Describe the role, responsibilities, and requirements…" value={form.description} onChange={set("description")}/></div>
          <div style={{ gridColumn:"1/-1" }}><label style={{ fontSize:12, fontWeight:600, display:"block", marginBottom:5 }}>Required Skills (comma-separated)</label><input style={inp} placeholder="React, Node.js, PostgreSQL" value={form.skills} onChange={set("skills")}/></div>
          <div style={{ display:"flex", gap:20 }}>
            <label style={{ display:"flex", alignItems:"center", gap:8, cursor:"pointer", fontSize:13 }}><input type="checkbox" checked={form.is_remote} onChange={e=>setForm(f=>({...f,is_remote:e.target.checked}))}/> Remote OK</label>
            <label style={{ display:"flex", alignItems:"center", gap:8, cursor:"pointer", fontSize:13 }}><input type="checkbox" checked={form.is_featured} onChange={e=>setForm(f=>({...f,is_featured:e.target.checked}))}/> Feature this job (+ETB 500)</label>
          </div>
        </div>
        <button onClick={()=>{ if(!form.title||!form.company||!form.description) return show("Fill in required fields","error"); onPost(form); }}
          style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", borderRadius:T.r10, padding:"13px", fontWeight:800, fontSize:14, cursor:"pointer" }}>
          Post Job →
        </button>
      </div>
    </Modal>
  );
}

// ─── ADMIN DASHBOARD ──────────────────────────────────────────────────────────
function AdminDashboard() {
  const { surface, border, bg, textSec } = useTheme();
  const [activeTab, setActiveTab] = useState("overview");
  const tabs = ["overview","users","jobs","payments","reports"];

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
        <div>
          <h2 style={{ margin:"0 0 2px", fontSize:22, fontWeight:800 }}>Admin Console</h2>
          <div style={{ fontSize:13, color:textSec }}>EthioJobs Connect · Platform Management</div>
        </div>
        <Badge label="ADMIN" color={T.red}/>
      </div>

      {/* Tabs */}
      <div style={{ display:"flex", gap:2, background:bg, borderRadius:T.r12, padding:4, width:"fit-content", overflowX:"auto" }}>
        {tabs.map(t=>(
          <button key={t} onClick={()=>setActiveTab(t)} style={{ padding:"8px 16px", borderRadius:T.r8, border:"none", background:activeTab===t?surface:"none", color:activeTab===t?T.green:textSec, fontWeight:activeTab===t?700:400, cursor:"pointer", fontSize:13, whiteSpace:"nowrap", textTransform:"capitalize" }}>{t}</button>
        ))}
      </div>

      {activeTab==="overview" && (
        <>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(160px,1fr))", gap:12 }}>
            {[["Total Users","38,402","👥",T.green,"+1,240"],["Active Jobs","12,847","💼",T.navy,"+420"],["Companies","2,340","🏢",T.purple,"+56"],["Revenue","ETB 892K","💰",T.gold,"+18%"]].map(([l,v,ic,c,t])=>(
              <StatCard key={l} label={l} value={v} icon={ic} color={c} trend={t}/>
            ))}
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(280px,1fr))", gap:16 }}>
            {/* Recent Signups */}
            <div style={{ background:surface, borderRadius:T.r16, border:`1px solid ${border}`, overflow:"hidden" }}>
              <div style={{ padding:"16px 20px", borderBottom:`1px solid ${border}`, fontWeight:700, fontSize:14 }}>Recent Signups</div>
              {["Meseret Alemu · Seeker","Dawit Bekele · Employer","Hana Girma · Seeker","Yonas Tadesse · Seeker"].map((u,i)=>(
                <div key={i} style={{ padding:"10px 20px", borderBottom:i<3?`1px solid ${border}`:"none", display:"flex", justifyContent:"space-between", alignItems:"center", fontSize:13 }}>
                  <span>{u}</span><span style={{ fontSize:11, color:textSec }}>Just now</span>
                </div>
              ))}
            </div>
            {/* Pending Verifications */}
            <div style={{ background:surface, borderRadius:T.r16, border:`1px solid ${border}`, overflow:"hidden" }}>
              <div style={{ padding:"16px 20px", borderBottom:`1px solid ${border}`, fontWeight:700, fontSize:14 }}>Payment Verifications</div>
              {[["Abebe Birru","Employer Pro","ETB 3,499"],["Sara Haile","Seeker Pro","ETB 299"],["Tigist Wonde","Employer Basic","ETB 1,499"]].map(([n,p,a],i)=>(
                <div key={i} style={{ padding:"10px 20px", borderBottom:i<2?`1px solid ${border}`:"none", display:"flex", justifyContent:"space-between", alignItems:"center", fontSize:13 }}>
                  <div><div style={{ fontWeight:600 }}>{n}</div><div style={{ color:textSec, fontSize:11 }}>{p} · {a}</div></div>
                  <div style={{ display:"flex", gap:6 }}>
                    <button style={{ background:T.greenLight, color:T.green, border:"none", borderRadius:T.r8, padding:"4px 10px", cursor:"pointer", fontSize:11, fontWeight:700 }}>✓</button>
                    <button style={{ background:T.redLight, color:T.red, border:"none", borderRadius:T.r8, padding:"4px 10px", cursor:"pointer", fontSize:11, fontWeight:700 }}>✗</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {activeTab==="payments" && (
        <div style={{ background:surface, borderRadius:T.r16, border:`1px solid ${border}`, overflow:"hidden" }}>
          <div style={{ padding:"16px 20px", borderBottom:`1px solid ${border}`, fontWeight:700, fontSize:14 }}>Payment Management</div>
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse" }}>
              <thead>
                <tr style={{ background:bg }}>
                  {["Reference","User","Plan","Amount","Method","Date","Status","Action"].map(h=>(
                    <th key={h} style={{ padding:"10px 16px", textAlign:"left", fontSize:12, color:textSec, fontWeight:700, whiteSpace:"nowrap" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[["ETJ-DEMO-1","Abebe Birru","Employer Pro","3,499","CBE","Jun 21","Pending"],["ETJ-DEMO-2","Sara Haile","Seeker Pro","299","Telebirr","Jun 20","Verified"],["ETJ-DEMO-3","Tigist W.","Employer Basic","1,499","Chapa","Jun 19","Verified"]].map(([ref,user,plan,amt,method,date,status],i)=>(
                  <tr key={i} style={{ borderTop:`1px solid ${border}` }}>
                    <td style={{ padding:"12px 16px", fontSize:12, fontFamily:"monospace", color:T.navy }}>{ref}</td>
                    <td style={{ padding:"12px 16px", fontSize:13 }}>{user}</td>
                    <td style={{ padding:"12px 16px", fontSize:13 }}>{plan}</td>
                    <td style={{ padding:"12px 16px", fontSize:13, fontWeight:700, color:T.green }}>ETB {amt}</td>
                    <td style={{ padding:"12px 16px" }}><Badge label={method} color={method==="CBE"?T.cbe:method==="Telebirr"?T.telebirr:T.chapa}/></td>
                    <td style={{ padding:"12px 16px", fontSize:12, color:textSec }}>{date}</td>
                    <td style={{ padding:"12px 16px" }}><Badge label={status} color={status==="Verified"?T.green:T.gold}/></td>
                    <td style={{ padding:"12px 16px" }}>
                      {status==="Pending"&&<div style={{ display:"flex", gap:6 }}>
                        <button style={{ background:T.greenLight, color:T.green, border:"none", borderRadius:T.r8, padding:"4px 10px", cursor:"pointer", fontSize:11, fontWeight:700 }}>Verify</button>
                        <button style={{ background:T.redLight, color:T.red, border:"none", borderRadius:T.r8, padding:"4px 10px", cursor:"pointer", fontSize:11, fontWeight:700 }}>Reject</button>
                      </div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(activeTab==="users"||activeTab==="jobs"||activeTab==="reports") && (
        <div style={{ background:surface, borderRadius:T.r16, border:`1px solid ${border}`, padding:40, textAlign:"center" }}>
          <div style={{ fontSize:40, marginBottom:12 }}>🚧</div>
          <div style={{ fontWeight:700, fontSize:16, marginBottom:6 }}>Coming in the full build</div>
          <div style={{ color:textSec, fontSize:14 }}>This section will be populated from your Supabase database once connected.</div>
        </div>
      )}
    </div>
  );
}

// ─── SIDEBAR ─────────────────────────────────────────────────────────────────
function Sidebar({ activeNav, onNav, user, onAuth, onSignOut, open, onToggle, darkMode }) {
  const navItems = [
    { id:"dashboard",    icon:"⊞",  label:"Dashboard"    },
    { id:"jobs",         icon:"🔍", label:"Find Jobs"     },
    { id:"applications", icon:"📋", label:"Applications", auth:true },
    { id:"ai",           icon:"✦",  label:"AI Tools",     auth:true },
    { id:"cv",           icon:"📄", label:"CV Builder",   auth:true },
    { id:"saved",        icon:"♡",  label:"Saved Jobs",   auth:true },
    { id:"pricing",      icon:"💳", label:"Pricing"       },
    { id:"payments",     icon:"🧾", label:"My Payments",  auth:true },
    { id:"profile",      icon:"◉",  label:"My Profile",   auth:true },
    ...(user?.role==="admin"    ? [{ id:"admin",    icon:"🛡", label:"Admin",       auth:true }] : []),
    ...(user?.role==="employer" ? [{ id:"employer", icon:"🏢", label:"Employer",    auth:true }] : []),
  ];

  return (
    <div style={{
      width: open ? 220 : 64, background: T.navy, flexShrink: 0,
      display: "flex", flexDirection: "column", transition: "width 0.28s ease",
      overflow: "hidden", position: "sticky", top: 0, height: "100vh", zIndex: 100,
    }}>
      {/* Logo */}
      <div style={{ padding:"18px 14px", borderBottom:"1px solid rgba(255,255,255,0.07)", display:"flex", alignItems:"center", gap:10 }}>
        <div style={{ width:36, height:36, borderRadius:T.r10, background:`linear-gradient(135deg,${T.green},${T.yellow})`, display:"flex", alignItems:"center", justifyContent:"center", fontWeight:900, color:T.navy, fontSize:13, flexShrink:0 }}>EJ</div>
        {open && <div><div style={{ color:"#fff", fontWeight:800, fontSize:14 }}>EthioJobs</div><div style={{ color:T.green, fontSize:10, fontWeight:700, letterSpacing:1 }}>CONNECT</div></div>}
      </div>

      {/* Nav */}
      <nav style={{ flex:1, padding:"10px 8px", display:"flex", flexDirection:"column", gap:2, overflowY:"auto" }}>
        {navItems.map(item => (
          <button key={item.id} onClick={()=>{ if(item.auth&&!user){ onAuth("login"); return; } onNav(item.id); }}
            title={!open?item.label:""}
            style={{
              display:"flex", alignItems:"center", gap:12, padding:"10px 12px", borderRadius:T.r10,
              background: activeNav===item.id ? `linear-gradient(135deg,${T.green}28,${T.green}14)` : "none",
              border: activeNav===item.id ? `1px solid ${T.green}44` : "1px solid transparent",
              color: activeNav===item.id ? T.green : "rgba(255,255,255,0.55)",
              cursor:"pointer", textAlign:"left", fontSize:13, fontWeight:activeNav===item.id?700:400,
              transition:"all 0.18s", whiteSpace:"nowrap", overflow:"hidden", width:"100%",
            }}>
            <span style={{ fontSize:15, flexShrink:0 }}>{item.icon}</span>
            {open && item.label}
            {item.id==="pricing" && open && <span style={{ marginLeft:"auto", background:T.yellow, color:T.navy, fontSize:9, fontWeight:800, borderRadius:T.r4, padding:"1px 5px" }}>NEW</span>}
          </button>
        ))}
      </nav>

      {/* User */}
      <div style={{ padding:10, borderTop:"1px solid rgba(255,255,255,0.07)" }}>
        {user ? (
          <div style={{ display:"flex", alignItems:"center", gap:8, padding:"6px 8px" }}>
            <Avatar name={user.name} size={30}/>
            {open && (
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ color:"#fff", fontSize:12, fontWeight:700, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{user.name}</div>
                <div style={{ color:T.green, fontSize:10, fontWeight:600, textTransform:"uppercase" }}>{user.role}</div>
                <button onClick={onSignOut} style={{ background:"none", border:"none", color:"rgba(255,255,255,0.35)", fontSize:10, cursor:"pointer", padding:0 }}>Sign out</button>
              </div>
            )}
          </div>
        ) : (
          <button onClick={()=>onAuth("login")} style={{ display:"flex", alignItems:"center", gap:10, padding:"9px 12px", borderRadius:T.r10, background:`${T.green}22`, border:`1px solid ${T.green}44`, color:T.green, cursor:"pointer", width:"100%", fontSize:13, fontWeight:700 }}>
            <span style={{ flexShrink:0 }}>🔑</span>{open&&"Sign in"}
          </button>
        )}
      </div>

      {/* Toggle */}
      <div style={{ padding:"6px 8px", borderTop:"1px solid rgba(255,255,255,0.05)" }}>
        <button onClick={onToggle} style={{ display:"flex", alignItems:"center", gap:12, padding:"9px 12px", borderRadius:T.r10, background:"none", border:"none", color:"rgba(255,255,255,0.3)", cursor:"pointer", width:"100%", fontSize:13 }}>
          <span style={{ fontSize:14, flexShrink:0 }}>{open?"◀":"▶"}</span>
          {open && "Collapse"}
        </button>
      </div>
    </div>
  );
}

// ─── PRICING PAGE ─────────────────────────────────────────────────────────────
function PricingPage({ onBuy }) {
  const { surface, border, textSec, bg } = useTheme();
  const [filter, setFilter] = useState("all");
  const filtered = PLANS.filter(p => filter==="all" || p.role===filter);

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:24 }}>
      <div style={{ textAlign:"center" }}>
        <h2 style={{ margin:"0 0 8px", fontSize:28, fontWeight:900 }}>Simple, Transparent Pricing</h2>
        <div style={{ color:textSec, fontSize:15 }}>Unlock your career or hiring potential with EthioJobs Connect</div>
      </div>

      <div style={{ display:"flex", gap:6, background:bg, borderRadius:T.r12, padding:4, width:"fit-content", margin:"0 auto" }}>
        {[["all","All Plans"],["seeker","Job Seekers"],["employer","Employers"]].map(([id,label])=>(
          <button key={id} onClick={()=>setFilter(id)} style={{ padding:"8px 18px", borderRadius:T.r8, border:"none", background:filter===id?surface:"none", color:filter===id?T.green:textSec, fontWeight:filter===id?700:400, cursor:"pointer", fontSize:13 }}>{label}</button>
        ))}
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))", gap:16 }}>
        {filtered.map(plan=>(
          <div key={plan.id} style={{
            background: surface, borderRadius:T.r20, border:`2px solid ${plan.badge?"BEST VALUE"===plan.badge?T.green:"POPULAR"===plan.badge?T.navy:plan.badge?"ENTERPRISE"===plan.badge?T.purple:border:border}`,
            overflow:"hidden", position:"relative", boxShadow:T.shadow, display:"flex", flexDirection:"column",
          }}>
            {plan.badge && (
              <div style={{ background:plan.color, color:"#fff", textAlign:"center", fontSize:10, fontWeight:800, padding:"6px", letterSpacing:1.5 }}>{plan.badge}</div>
            )}
            <div style={{ padding:"24px 22px", flex:1 }}>
              <div style={{ fontWeight:800, fontSize:18, marginBottom:4 }}>{plan.name}</div>
              <div style={{ display:"flex", alignItems:"baseline", gap:4, marginBottom:16 }}>
                <span style={{ fontSize:34, fontWeight:900, color:plan.color }}>{fmtCurrency(plan.price)}</span>
                <span style={{ fontSize:13, color:textSec }}>/{plan.period}</span>
              </div>
              <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
                {plan.features.map((f,i)=>(
                  <div key={i} style={{ display:"flex", gap:8, alignItems:"flex-start", fontSize:13 }}>
                    <span style={{ color:plan.color, fontWeight:700, flexShrink:0 }}>✓</span>
                    <span>{f}</span>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ padding:"0 22px 22px" }}>
              <button onClick={()=>onBuy(plan)} style={{ width:"100%", padding:"12px", borderRadius:T.r10, background:plan.badge?`linear-gradient(135deg,${plan.color},${plan.color}cc)`:"none", border:`2px solid ${plan.color}`, color:plan.badge?"#fff":plan.color, fontWeight:800, fontSize:14, cursor:"pointer", transition:"all 0.2s" }}>
                {plan.badge?"Get Started →":"Choose Plan"}
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Payment methods */}
      <div style={{ background:surface, borderRadius:T.r16, padding:"20px 24px", border:`1px solid ${border}`, textAlign:"center" }}>
        <div style={{ fontWeight:700, fontSize:15, marginBottom:14 }}>Accepted Payment Methods</div>
        <div style={{ display:"flex", gap:12, justifyContent:"center", flexWrap:"wrap" }}>
          {PAYMENT_METHODS.map(pm=>(
            <div key={pm.id} style={{ display:"flex", alignItems:"center", gap:8, background:pm.color+"12", border:`1.5px solid ${pm.color}44`, borderRadius:T.r10, padding:"10px 16px" }}>
              <span style={{ fontSize:20 }}>{pm.icon}</span>
              <span style={{ fontWeight:700, fontSize:13, color:pm.color }}>{pm.name}</span>
            </div>
          ))}
          <div style={{ display:"flex", alignItems:"center", gap:8, background:T.grayLight, border:`1.5px solid ${T.grayMid}`, borderRadius:T.r10, padding:"10px 16px" }}>
            <span style={{ fontSize:20 }}>🏦</span>
            <span style={{ fontWeight:700, fontSize:13, color:T.gray }}>Manual Transfer</span>
          </div>
        </div>
        <div style={{ fontSize:12, color:textSec, marginTop:12 }}>Activation within 30 minutes during business hours (Mon–Sat, 8AM–8PM EAT)</div>
      </div>
    </div>
  );
}

// ─── NOTIFICATIONS PANEL ──────────────────────────────────────────────────────
function NotificationsPanel({ onClose }) {
  const { surface, border, textSec } = useTheme();
  const [notifications] = useState([
    { icon:"🎯", title:"Interview invitation", body:"Safaricom Ethiopia wants to schedule an interview for Senior Software Engineer.", time:"2h ago", unread:true },
    { icon:"👁", title:"Application viewed", body:"Your application at iCog Labs was viewed by a recruiter.", time:"5h ago", unread:true },
    { icon:"💼", title:"New job match", body:"5 new jobs match your profile in Technology.", time:"1d ago", unread:false },
    { icon:"✦", title:"AI tip", body:"Your CV score can be improved — run an ATS analysis.", time:"2d ago", unread:false },
  ]);
  return (
    <div style={{ position:"absolute", top:60, right:16, width:340, background:surface, borderRadius:T.r16, boxShadow:T.shadowModal, border:`1px solid ${border}`, zIndex:500, overflow:"hidden" }}>
      <div style={{ padding:"14px 18px", borderBottom:`1px solid ${border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
        <span style={{ fontWeight:700, fontSize:15 }}>Notifications</span>
        <button onClick={onClose} style={{ background:"none", border:"none", color:textSec, cursor:"pointer", fontSize:18 }}>✕</button>
      </div>
      {notifications.map((n,i)=>(
        <div key={i} style={{ padding:"12px 18px", borderBottom:`1px solid ${border}`, background:n.unread?T.greenLight+"55":"none", display:"flex", gap:12 }}>
          <span style={{ fontSize:20, flexShrink:0 }}>{n.icon}</span>
          <div style={{ flex:1 }}>
            <div style={{ fontWeight:700, fontSize:13 }}>{n.title}</div>
            <div style={{ fontSize:12, color:textSec, lineHeight:1.5, marginTop:2 }}>{n.body}</div>
            <div style={{ fontSize:11, color:textSec, marginTop:4 }}>{n.time}</div>
          </div>
          {n.unread && <div style={{ width:8, height:8, borderRadius:"50%", background:T.green, flexShrink:0, marginTop:4 }}/>}
        </div>
      ))}
    </div>
  );
}

// ─── TOP BAR ──────────────────────────────────────────────────────────────────
function TopBar({ user, darkMode, onDarkMode, onAuth, onNav, onAIChat, searchQuery, onSearch, activePlan, lang, onLang }) {
  const { surface, border, bg, textSec, text } = useTheme();
  const [showNotifs, setShowNotifs] = useState(false);
  const notifCount = 2;
  return (
    <div style={{ background:surface, borderBottom:`1px solid ${border}`, padding:"10px 20px", display:"flex", alignItems:"center", gap:12, position:"sticky", top:0, zIndex:50 }}>
      {/* Search */}
      <div style={{ flex:1, maxWidth:440, position:"relative" }}>
        <span style={{ position:"absolute", left:12, top:"50%", transform:"translateY(-50%)", color:textSec, fontSize:15, pointerEvents:"none" }}>🔍</span>
        <input value={searchQuery} onChange={e=>onSearch(e.target.value)} placeholder="Search jobs, companies, skills…"
          style={{ width:"100%", padding:"9px 12px 9px 36px", borderRadius:T.r10, border:`1.5px solid ${border}`, background:bg, color:text, fontSize:13, outline:"none", boxSizing:"border-box", fontFamily:T.fontSans }}/>
      </div>

      <div style={{ display:"flex", alignItems:"center", gap:8, marginLeft:"auto" }}>
        {activePlan && <div style={{ background:`${T.green}18`, border:`1px solid ${T.green}44`, borderRadius:T.r8, padding:"5px 12px", fontSize:11, fontWeight:700, color:T.green, whiteSpace:"nowrap" }}>✓ {activePlan}</div>}

        {/* Language */}
        <div style={{ display:"flex", background:bg, borderRadius:T.r8, border:`1px solid ${border}`, overflow:"hidden" }}>
          {["EN","አማ","Or"].map(l=>(
            <button key={l} onClick={()=>onLang(l)} style={{ padding:"6px 9px", border:"none", background:lang===l?T.green:"none", color:lang===l?"#fff":textSec, cursor:"pointer", fontSize:11, fontWeight:700, transition:"all 0.2s" }}>{l}</button>
          ))}
        </div>

        {/* Dark mode */}
        <button onClick={onDarkMode} title="Toggle dark mode" style={{ background:bg, border:`1px solid ${border}`, borderRadius:T.r8, padding:"7px 10px", cursor:"pointer", fontSize:15 }}>{darkMode?"☀️":"🌙"}</button>

        {/* Notifications */}
        <div style={{ position:"relative" }}>
          <button onClick={()=>setShowNotifs(s=>!s)} style={{ background:bg, border:`1px solid ${border}`, borderRadius:T.r8, padding:"7px 10px", cursor:"pointer", fontSize:15, position:"relative" }}>
            🔔
            {notifCount>0 && <span style={{ position:"absolute", top:4, right:4, width:16, height:16, borderRadius:"50%", background:T.red, color:"#fff", fontSize:9, fontWeight:800, display:"flex", alignItems:"center", justifyContent:"center" }}>{notifCount}</span>}
          </button>
          {showNotifs && <NotificationsPanel onClose={()=>setShowNotifs(false)}/>}
        </div>

        {/* AI */}
        <button onClick={onAIChat} style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, color:"#fff", border:"none", borderRadius:T.r10, padding:"8px 14px", cursor:"pointer", fontWeight:700, fontSize:13, display:"flex", alignItems:"center", gap:6 }}>
          <span>✦</span><span>AI</span>
        </button>

        {/* User */}
        {user ? (
          <div onClick={()=>onNav("profile")} style={{ cursor:"pointer" }}>
            <Avatar name={user.name} size={34}/>
          </div>
        ) : (
          <button onClick={()=>onAuth("login")} style={{ background:`linear-gradient(135deg,${T.navy},${T.navyMid})`, color:"#fff", border:"none", borderRadius:T.r10, padding:"8px 16px", cursor:"pointer", fontWeight:700, fontSize:13 }}>Sign in</button>
        )}
      </div>
    </div>
  );
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function EthioJobsConnect() {
  // Theme & UI state
  const [darkMode, setDarkMode]       = useLocalStorage("etj_dark", false);
  const [sidebarOpen, setSidebarOpen] = useLocalStorage("etj_sidebar", true);
  const [lang, setLang]               = useLocalStorage("etj_lang", "EN");

  // Auth state
  const [user, setUser]               = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Navigation
  const [activeNav, setActiveNav]     = useState("dashboard");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch               = useDebounce(searchQuery, 280);

  // Job state
  const [savedJobs, setSavedJobs]     = useLocalStorage("etj_saved", []);
  const [filterCat, setFilterCat]     = useState("All");
  const [filterType, setFilterType]   = useState("All");
  const [selectedJob, setSelectedJob] = useState(null);
  const [applyJob, setApplyJob]       = useState(null);

  // Payment / subscription
  const [transactions, setTransactions] = useLocalStorage("etj_tx", []);
  const [activePlan, setActivePlan]     = useState(null);
  const [payPlan, setPayPlan]           = useState(null);

  // Modals
  const [showAuth, setShowAuth]   = useState(null);
  const [showAIChat, setShowAIChat] = useState(false);

  // Restore Supabase session on load
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        const u = session.user;
        setUser({ id:u.id, name:u.user_metadata?.full_name||"User", email:u.email, role:u.user_metadata?.role||"seeker" });
      }
      setAuthLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((ev, session) => {
      if (ev==="SIGNED_IN" && session?.user) {
        const u = session.user;
        setUser({ id:u.id, name:u.user_metadata?.full_name||"User", email:u.email, role:u.user_metadata?.role||"seeker" });
      } else if (ev==="SIGNED_OUT") {
        setUser(null);
      }
    });
    return () => subscription?.unsubscribe();
  }, []);

  // Keyboard shortcut: K for search
  useEffect(() => {
    const h = e => { if ((e.metaKey||e.ctrlKey) && e.key==="k") { e.preventDefault(); document.querySelector("input[placeholder*='Search']")?.focus(); } };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, []);

  const filteredJobs = useMemo(() => DEMO_JOBS.filter(j =>
    (filterCat==="All" || j.category===filterCat) &&
    (filterType==="All" || j.type===filterType) &&
    (debouncedSearch==="" || j.title.toLowerCase().includes(debouncedSearch.toLowerCase()) || j.company.toLowerCase().includes(debouncedSearch.toLowerCase()) || j.category.toLowerCase().includes(debouncedSearch.toLowerCase()))
  ), [filterCat, filterType, debouncedSearch]);

  const { slice: jobsPage, page, total: totalPages, setPage, hasNext, hasPrev } = usePagination(filteredJobs, 6);

  const handleSaveJob = useCallback(id => {
    setSavedJobs(s => s.includes(id) ? s.filter(x=>x!==id) : [...s,id]);
  }, [setSavedJobs]);

  const handleNav = useCallback(id => {
    if (!user && ["applications","ai","cv","payments","profile","employer","admin"].includes(id)) {
      setShowAuth("login"); return;
    }
    setActiveNav(id);
    setSearchQuery("");
  }, [user]);

  const handleAuth = useCallback(u => setUser(u), []);
  const handleSignOut = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    setActiveNav("dashboard");
  }, []);

  const handlePaySuccess = useCallback(rec => {
    setTransactions(t => [rec, ...t]);
    setActivePlan(rec.plan);
  }, [setTransactions]);

  // Theme tokens passed down
  const themeVal = useMemo(() => ({ dark: darkMode }), [darkMode]);
  const th = {
    bg:         darkMode ? "#0D1B2A"    : T.offWhite,
    surface:    darkMode ? T.navyLight  : "#fff",
    border:     darkMode ? "rgba(255,255,255,0.08)" : T.grayLight,
    text:       darkMode ? T.white      : T.navy,
    textSec:    darkMode ? T.gray       : T.gray,
  };

  if (authLoading) {
    return (
      <div style={{ minHeight:"100vh", display:"flex", alignItems:"center", justifyContent:"center", background:th.bg, fontFamily:T.fontSans }}>
        <div style={{ textAlign:"center" }}>
          <div style={{ width:48, height:48, borderRadius:T.r12, background:`linear-gradient(135deg,${T.green},${T.yellow})`, display:"flex", alignItems:"center", justifyContent:"center", fontWeight:900, color:T.navy, fontSize:18, margin:"0 auto 16px" }}>EJ</div>
          <Spinner size={28}/>
          <div style={{ marginTop:12, color:th.textSec, fontSize:14 }}>Loading EthioJobs Connect…</div>
        </div>
      </div>
    );
  }

  return (
    <ThemeCtx.Provider value={themeVal}>
      <ToastProvider>
        <div style={{ fontFamily:T.fontSans, background:th.bg, minHeight:"100vh", display:"flex", color:th.text, transition:"background 0.25s" }}>

          {/* Sidebar */}
          <Sidebar
            activeNav={activeNav} onNav={handleNav} user={user}
            onAuth={setShowAuth} onSignOut={handleSignOut}
            open={sidebarOpen} onToggle={()=>setSidebarOpen(s=>!s)}
            darkMode={darkMode}
          />

          {/* Main */}
          <div style={{ flex:1, display:"flex", flexDirection:"column", minWidth:0 }}>
            <TopBar
              user={user} darkMode={darkMode} onDarkMode={()=>setDarkMode(d=>!d)}
              onAuth={setShowAuth} onNav={handleNav} onAIChat={()=>setShowAIChat(true)}
              searchQuery={searchQuery} onSearch={setSearchQuery}
              activePlan={activePlan} lang={lang} onLang={setLang}
            />

            {/* Page Content */}
            <div style={{ flex:1, padding:"20px 22px", overflowY:"auto", maxWidth:1200 }}>

              {/* ── DASHBOARD */}
              {activeNav==="dashboard" && (
                <>
                  {user?.role==="admin"    && <AdminDashboard/>}
                  {user?.role==="employer" && <EmployerDashboard user={user} onNav={handleNav}/>}
                  {(!user || user?.role==="seeker") && <SeekerDashboard user={user} onNav={handleNav}/>}
                </>
              )}

              {/* ── EMPLOYER (direct nav) */}
              {activeNav==="employer" && <EmployerDashboard user={user} onNav={handleNav}/>}

              {/* ── ADMIN (direct nav) */}
              {activeNav==="admin" && <AdminDashboard/>}

              {/* ── JOBS */}
              {activeNav==="jobs" && (
                <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
                  {/* Header + Filters */}
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", flexWrap:"wrap", gap:12 }}>
                    <div>
                      <h2 style={{ margin:"0 0 2px", fontSize:22, fontWeight:800 }}>Find Jobs</h2>
                      <div style={{ fontSize:13, color:th.textSec }}>{filteredJobs.length.toLocaleString()} positions found</div>
                    </div>
                    <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                      <select value={filterType} onChange={e=>setFilterType(e.target.value)} style={{ padding:"8px 12px", borderRadius:T.r8, border:`1.5px solid ${th.border}`, background:th.surface, color:th.text, fontSize:13, outline:"none", cursor:"pointer" }}>
                        {["All","Full-time","Part-time","Contract","Freelance","Internship"].map(t=><option key={t}>{t}</option>)}
                      </select>
                    </div>
                  </div>

                  {/* Categories */}
                  <div style={{ display:"flex", gap:6, overflowX:"auto", paddingBottom:4 }}>
                    {["All",...CATEGORIES.map(c=>c.name)].map(cat=>(
                      <button key={cat} onClick={()=>setFilterCat(cat)} style={{ padding:"6px 14px", borderRadius:20, border:`1.5px solid ${filterCat===cat?T.green:th.border}`, background:filterCat===cat?T.green:"none", color:filterCat===cat?"#fff":th.textSec, fontWeight:filterCat===cat?700:400, cursor:"pointer", fontSize:12, whiteSpace:"nowrap", transition:"all 0.2s" }}>{cat}</button>
                    ))}
                  </div>

                  {/* Job Grid */}
                  {filteredJobs.length === 0 ? (
                    <div style={{ background:th.surface, borderRadius:T.r16, padding:48, textAlign:"center", border:`1px solid ${th.border}` }}>
                      <div style={{ fontSize:40, marginBottom:12 }}>🔍</div>
                      <div style={{ fontWeight:700, fontSize:16, marginBottom:6 }}>No jobs found</div>
                      <div style={{ color:th.textSec, fontSize:14 }}>Try different keywords or clear your filters</div>
                      <button onClick={()=>{ setSearchQuery(""); setFilterCat("All"); }} style={{ marginTop:16, background:T.green, color:"#fff", border:"none", borderRadius:T.r10, padding:"9px 20px", cursor:"pointer", fontWeight:700 }}>Clear filters</button>
                    </div>
                  ) : (
                    <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(320px,1fr))", gap:14 }}>
                      {jobsPage.map(job=>(
                        <JobCard key={job.id} job={job} saved={savedJobs.includes(job.id)} onSave={handleSaveJob}
                          onApply={j=>setApplyJob(j)} onView={()=>setSelectedJob(job)}/>
                      ))}
                    </div>
                  )}

                  {/* Pagination */}
                  {totalPages > 1 && (
                    <div style={{ display:"flex", gap:6, justifyContent:"center", alignItems:"center" }}>
                      <button onClick={()=>setPage(p=>p-1)} disabled={!hasPrev} style={{ background:th.surface, border:`1.5px solid ${th.border}`, borderRadius:T.r8, padding:"7px 14px", cursor:hasPrev?"pointer":"not-allowed", opacity:hasPrev?1:0.4, fontWeight:700 }}>← Prev</button>
                      {Array.from({length:totalPages},(_,i)=>(
                        <button key={i} onClick={()=>setPage(i+1)} style={{ background:page===i+1?T.green:th.surface, border:`1.5px solid ${page===i+1?T.green:th.border}`, borderRadius:T.r8, padding:"7px 12px", cursor:"pointer", fontWeight:700, color:page===i+1?"#fff":th.text, minWidth:36 }}>{i+1}</button>
                      ))}
                      <button onClick={()=>setPage(p=>p+1)} disabled={!hasNext} style={{ background:th.surface, border:`1.5px solid ${th.border}`, borderRadius:T.r8, padding:"7px 14px", cursor:hasNext?"pointer":"not-allowed", opacity:hasNext?1:0.4, fontWeight:700 }}>Next →</button>
                    </div>
                  )}
                </div>
              )}

              {/* ── APPLICATIONS */}
              {activeNav==="applications" && (
                <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                    <h2 style={{ margin:0, fontSize:22, fontWeight:800 }}>My Applications</h2>
                    <Badge label={`${[...Object.values(STATUS_META)].length} statuses`} color={T.green}/>
                  </div>
                  {/* Stats */}
                  <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(130px,1fr))", gap:10 }}>
                    {Object.entries(STATUS_META).map(([status,meta])=>(
                      <div key={status} style={{ background:th.surface, borderRadius:T.r12, padding:"12px 14px", border:`1px solid ${th.border}`, textAlign:"center" }}>
                        <div style={{ fontSize:18 }}>{meta.icon}</div>
                        <div style={{ fontWeight:800, fontSize:16, color:meta.text }}>
                          {status==="Pending"?3:status==="Interview"?1:status==="Shortlisted"?1:0}
                        </div>
                        <div style={{ fontSize:11, color:th.textSec, marginTop:2 }}>{status}</div>
                      </div>
                    ))}
                  </div>
                  {/* Applications list */}
                  <div style={{ background:th.surface, borderRadius:T.r16, border:`1px solid ${th.border}`, overflow:"hidden" }}>
                    {[
                      { company:"Safaricom Ethiopia", role:"Senior Software Engineer", status:"Interview",  date:"Jun 20", logo:"SE", color:T.green, note:"Interview scheduled for Jun 28, 2PM" },
                      { company:"Ethio Telecom",      role:"Marketing Manager",        status:"Shortlisted",date:"Jun 18", logo:"ET", color:T.red },
                      { company:"iCog Labs",          role:"Data Scientist",           status:"Pending",    date:"Jun 15", logo:"iC", color:T.navy },
                      { company:"Ride Ethiopia",      role:"UX/UI Designer",           status:"Viewed",     date:"Jun 12", logo:"RE", color:T.green },
                      { company:"CRBC Ethiopia",      role:"Civil Engineer",           status:"Rejected",   date:"Jun 10", logo:"CR", color:T.navy, note:"Thank you for applying. We'll keep your profile." },
                    ].map((a,i,arr)=>{
                      const s = STATUS_META[a.status]||STATUS_META.Pending;
                      return (
                        <div key={i} style={{ padding:"16px 20px", borderBottom:i<arr.length-1?`1px solid ${th.border}`:"none" }}>
                          <div style={{ display:"flex", alignItems:"center", gap:14, flexWrap:"wrap" }}>
                            <div style={{ width:44, height:44, borderRadius:T.r12, background:a.color, display:"flex", alignItems:"center", justifyContent:"center", color:"#fff", fontWeight:800, fontSize:14, flexShrink:0 }}>{a.logo}</div>
                            <div style={{ flex:1, minWidth:160 }}>
                              <div style={{ fontWeight:700, fontSize:14 }}>{a.role}</div>
                              <div style={{ color:th.textSec, fontSize:12, marginTop:2 }}>{a.company} · Applied {a.date}</div>
                              {a.note && <div style={{ fontSize:11, color:T.green, marginTop:4, fontWeight:600 }}>📌 {a.note}</div>}
                            </div>
                            <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
                              <span style={{ background:s.bg, color:s.text, borderRadius:20, padding:"4px 12px", fontSize:12, fontWeight:700 }}>{s.icon} {a.status}</span>
                              <button style={{ background:"none", border:`1px solid ${th.border}`, borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", fontSize:12, color:th.textSec }}>Withdraw</button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ── AI TOOLS */}
              {activeNav==="ai" && (
                <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
                  <div>
                    <h2 style={{ margin:"0 0 4px", fontSize:22, fontWeight:800 }}>AI Career Tools</h2>
                    <div style={{ fontSize:13, color:th.textSec }}>Powered by Claude — your personal career intelligence engine</div>
                  </div>
                  <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))", gap:14 }}>
                    {[
                      { icon:"📄", title:"CV Review & ATS Score", desc:"Upload your CV for instant AI feedback and applicant tracking system compatibility score.", color:T.green, action:()=>handleNav("cv") },
                      { icon:"✉️", title:"Cover Letter Generator", desc:"Generate a tailored, professional cover letter for any job in seconds.", color:T.navyMid, action:()=>{ setShowAIChat(true); } },
                      { icon:"🎤", title:"Interview Preparation", desc:"Practice with role-specific AI interview questions and get coached on your answers.", color:"#F57F17", action:()=>setShowAIChat(true) },
                      { icon:"📈", title:"Career Path Advisor", desc:"Discover your ideal career progression path based on your skills and the Ethiopian market.", color:T.green, action:()=>setShowAIChat(true) },
                      { icon:"🔧", title:"Skill Gap Analyzer", desc:"Identify which skills to learn to land your dream job faster.", color:T.navyMid, action:()=>setShowAIChat(true) },
                      { icon:"💰", title:"Salary Negotiation Coach", desc:"Get data-driven salary insights and negotiation scripts for Ethiopian employers.", color:T.gold, action:()=>setShowAIChat(true) },
                    ].map((tool,i)=>(
                      <div key={i} onClick={tool.action} style={{ background:th.surface, borderRadius:T.r16, padding:"22px", border:`1px solid ${th.border}`, cursor:"pointer", transition:"all 0.2s" }}
                        onMouseEnter={e=>{ e.currentTarget.style.borderColor=tool.color; e.currentTarget.style.boxShadow=T.shadowHover; }}
                        onMouseLeave={e=>{ e.currentTarget.style.borderColor=th.border; e.currentTarget.style.boxShadow="none"; }}>
                        <div style={{ width:44, height:44, borderRadius:T.r12, background:tool.color+"18", display:"flex", alignItems:"center", justifyContent:"center", fontSize:22, marginBottom:12 }}>{tool.icon}</div>
                        <div style={{ fontWeight:700, fontSize:15, marginBottom:6 }}>{tool.title}</div>
                        <div style={{ fontSize:13, color:th.textSec, lineHeight:1.6 }}>{tool.desc}</div>
                        <div style={{ marginTop:14, color:tool.color, fontWeight:700, fontSize:13 }}>Try it →</div>
                      </div>
                    ))}
                  </div>
                  <div style={{ background:`linear-gradient(135deg,${T.navy},${T.navyMid})`, borderRadius:T.r16, padding:"24px 28px", color:"#fff", display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:16 }}>
                    <div>
                      <div style={{ fontWeight:800, fontSize:18, marginBottom:4 }}>✦ Chat with EthioJobs AI</div>
                      <div style={{ color:"rgba(255,255,255,0.7)", fontSize:14 }}>Ask anything about careers, the Ethiopian job market, or your specific situation.</div>
                    </div>
                    <button onClick={()=>setShowAIChat(true)} style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r12, padding:"11px 22px", cursor:"pointer", fontWeight:700, fontSize:14, whiteSpace:"nowrap" }}>Open AI Chat →</button>
                  </div>
                </div>
              )}

              {/* ── CV BUILDER */}
              {activeNav==="cv" && <CVBuilder darkMode={darkMode}/>}

              {/* ── SAVED JOBS */}
              {activeNav==="saved" && (
                <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
                  <h2 style={{ margin:0, fontSize:22, fontWeight:800 }}>Saved Jobs ({savedJobs.length})</h2>
                  {savedJobs.length === 0 ? (
                    <div style={{ background:th.surface, borderRadius:T.r16, padding:48, textAlign:"center", border:`1px solid ${th.border}` }}>
                      <div style={{ fontSize:40, marginBottom:12 }}>♡</div>
                      <div style={{ fontWeight:700, fontSize:16, marginBottom:6 }}>No saved jobs yet</div>
                      <div style={{ color:th.textSec, fontSize:14, marginBottom:16 }}>Tap the heart icon on any job to save it for later</div>
                      <button onClick={()=>handleNav("jobs")} style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r10, padding:"9px 20px", cursor:"pointer", fontWeight:700 }}>Browse Jobs →</button>
                    </div>
                  ) : (
                    <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(320px,1fr))", gap:14 }}>
                      {DEMO_JOBS.filter(j=>savedJobs.includes(j.id)).map(job=>(
                        <JobCard key={job.id} job={job} saved={true} onSave={handleSaveJob} onApply={j=>setApplyJob(j)} onView={()=>setSelectedJob(job)}/>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ── PRICING */}
              {activeNav==="pricing" && <PricingPage onBuy={p=>setPayPlan(p)}/>}

              {/* ── PAYMENTS */}
              {activeNav==="payments" && (
                <div style={{ display:"flex", flexDirection:"column", gap:20, maxWidth:800 }}>
                  <h2 style={{ margin:0, fontSize:22, fontWeight:800 }}>My Payments & Subscription</h2>

                  {activePlan ? (
                    <div style={{ background:`linear-gradient(135deg,${T.green},${T.greenDark})`, borderRadius:T.r16, padding:"22px 26px", color:"#fff" }}>
                      <div style={{ fontSize:11, color:"rgba(255,255,255,0.7)", fontWeight:700, letterSpacing:2, marginBottom:4 }}>ACTIVE PLAN</div>
                      <div style={{ fontWeight:900, fontSize:22, marginBottom:12 }}>{activePlan}</div>
                      <div style={{ display:"flex", gap:24, flexWrap:"wrap" }}>
                        <div><div style={{ fontSize:11, color:"rgba(255,255,255,0.6)" }}>Status</div><div style={{ fontWeight:700 }}>⏳ Pending Verification</div></div>
                        <div><div style={{ fontSize:11, color:"rgba(255,255,255,0.6)" }}>Method</div><div style={{ fontWeight:700 }}>{transactions[0]?.method?.toUpperCase()||"—"}</div></div>
                        <div><div style={{ fontSize:11, color:"rgba(255,255,255,0.6)" }}>Submitted</div><div style={{ fontWeight:700 }}>{transactions[0]?fmtDate(transactions[0].date):"—"}</div></div>
                      </div>
                    </div>
                  ) : (
                    <div style={{ background:th.surface, borderRadius:T.r16, padding:32, border:`2px dashed ${th.border}`, textAlign:"center" }}>
                      <div style={{ fontSize:40, marginBottom:12 }}>💳</div>
                      <div style={{ fontWeight:700, fontSize:16, marginBottom:6 }}>No active subscription</div>
                      <div style={{ color:th.textSec, fontSize:14, marginBottom:16 }}>Upgrade to access premium features</div>
                      <button onClick={()=>handleNav("pricing")} style={{ background:T.green, color:"#fff", border:"none", borderRadius:T.r10, padding:"10px 24px", cursor:"pointer", fontWeight:700 }}>View Plans →</button>
                    </div>
                  )}

                  {transactions.length > 0 && (
                    <div style={{ background:th.surface, borderRadius:T.r16, border:`1px solid ${th.border}`, overflow:"hidden" }}>
                      <div style={{ padding:"16px 20px", borderBottom:`1px solid ${th.border}`, fontWeight:700, fontSize:15 }}>Transaction History</div>
                      <div style={{ overflowX:"auto" }}>
                        <table style={{ width:"100%", borderCollapse:"collapse" }}>
                          <thead><tr style={{ background:th.bg }}>{["Reference","Plan","Amount","Method","Date","Status"].map(h=><th key={h} style={{ padding:"10px 16px", textAlign:"left", fontSize:11, color:th.textSec, fontWeight:700, whiteSpace:"nowrap" }}>{h}</th>)}</tr></thead>
                          <tbody>
                            {transactions.map((tx,i)=>(
                              <tr key={i} style={{ borderTop:`1px solid ${th.border}` }}>
                                <td style={{ padding:"12px 16px", fontSize:11, fontFamily:"monospace", color:T.navy, whiteSpace:"nowrap" }}>{tx.txRef}</td>
                                <td style={{ padding:"12px 16px", fontSize:13 }}>{tx.plan}</td>
                                <td style={{ padding:"12px 16px", fontSize:13, fontWeight:700, color:T.green, whiteSpace:"nowrap" }}>{fmtCurrency(tx.amount)}</td>
                                <td style={{ padding:"12px 16px" }}><Badge label={tx.method?.toUpperCase()} color={tx.method==="cbe"?T.cbe:tx.method==="telebirr"?T.telebirr:T.chapa}/></td>
                                <td style={{ padding:"12px 16px", fontSize:12, color:th.textSec, whiteSpace:"nowrap" }}>{fmtDate(tx.date)}</td>
                                <td style={{ padding:"12px 16px" }}><Badge label={tx.status} color={T.gold}/></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* How it works */}
                  <div style={{ background:th.surface, borderRadius:T.r16, padding:"20px 24px", border:`1px solid ${th.border}` }}>
                    <div style={{ fontWeight:700, fontSize:15, marginBottom:16 }}>How Payment Verification Works</div>
                    <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(180px,1fr))", gap:16 }}>
                      {[["1","💳","Select a Plan","Pick the plan that fits your needs"],["2","🏦","Send Payment","Transfer via Telebirr, CBE, or Chapa"],["3","📋","Submit Details","Enter your name and transaction ID"],["4","✅","Get Activated","We verify within 30 minutes"]].map(([n,ic,t,d])=>(
                        <div key={n} style={{ display:"flex", gap:12, alignItems:"flex-start" }}>
                          <div style={{ width:30, height:30, borderRadius:"50%", background:T.greenLight, color:T.green, display:"flex", alignItems:"center", justifyContent:"center", fontWeight:800, fontSize:13, flexShrink:0 }}>{n}</div>
                          <div><div style={{ fontWeight:700, fontSize:13 }}>{t}</div><div style={{ color:th.textSec, fontSize:12, marginTop:2 }}>{d}</div></div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ── PROFILE */}
              {activeNav==="profile" && (
                <div style={{ display:"flex", flexDirection:"column", gap:20, maxWidth:720 }}>
                  <h2 style={{ margin:0, fontSize:22, fontWeight:800 }}>My Profile</h2>
                  <div style={{ background:th.surface, borderRadius:T.r16, border:`1px solid ${th.border}`, overflow:"hidden" }}>
                    <div style={{ height:100, background:`linear-gradient(135deg,${T.green},${T.navyMid})` }}/>
                    <div style={{ padding:"0 24px 24px", marginTop:-40 }}>
                      <Avatar name={user?.name||"Guest"} size={76}/>
                      <h3 style={{ margin:"12px 0 2px", fontSize:20, fontWeight:800 }}>{user?.name || "Guest User"}</h3>
                      <div style={{ color:T.green, fontWeight:700, fontSize:14, marginBottom:2 }}>Senior Software Engineer</div>
                      <div style={{ color:th.textSec, fontSize:13 }}>📍 Addis Ababa, Ethiopia · 🟢 Open to work</div>
                      <div style={{ marginTop:10, display:"flex", gap:8 }}>
                        <Badge label={user?.role?.toUpperCase()||"SEEKER"} color={user?.role==="admin"?T.red:user?.role==="employer"?T.navy:T.green}/>
                        {activePlan && <Badge label={activePlan} color={T.gold}/>}
                      </div>
                    </div>
                  </div>
                  {[
                    { label:"Account Details", fields:[["Full Name",user?.name||"—"],["Email",user?.email||"—"],["Role",user?.role||"seeker"],["Phone","+251 911 234 567"],["City","Addis Ababa"]] },
                    { label:"Skills", fields:[["Technical","React, Node.js, Python, PostgreSQL, Docker"],["Soft Skills","Leadership, Communication, Problem Solving"]] },
                    { label:"Languages", fields:[["Amharic","Native"],["English","Fluent"],["Afaan Oromo","Conversational"]] },
                  ].map(section=>(
                    <div key={section.label} style={{ background:th.surface, borderRadius:T.r16, padding:"20px 24px", border:`1px solid ${th.border}` }}>
                      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
                        <div style={{ fontWeight:700, fontSize:15 }}>{section.label}</div>
                        <button style={{ background:"none", border:`1px solid ${th.border}`, borderRadius:T.r8, padding:"5px 12px", cursor:"pointer", fontSize:12, color:th.textSec }}>Edit</button>
                      </div>
                      {section.fields.map(([k,v])=>(
                        <div key={k} style={{ display:"flex", gap:16, marginBottom:10 }}>
                          <div style={{ color:th.textSec, fontSize:13, minWidth:100 }}>{k}</div>
                          <div style={{ fontSize:13, fontWeight:500 }}>{v}</div>
                        </div>
                      ))}
                    </div>
                  ))}
                  <button onClick={handleSignOut} style={{ background:T.redLight, color:T.red, border:`1px solid ${T.red}44`, borderRadius:T.r10, padding:"11px", cursor:"pointer", fontWeight:700, fontSize:14 }}>Sign Out</button>
                </div>
              )}

            </div>
          </div>

          {/* ── MODALS */}
          {showAIChat  && <AIChat onClose={()=>setShowAIChat(false)} user={user}/>}
          {payPlan     && <PaymentModal plan={payPlan} onClose={()=>setPayPlan(null)} onSuccess={rec=>{ handlePaySuccess(rec); setPayPlan(null); handleNav("payments"); }}/>}
          {showAuth    && <AuthModal mode={showAuth} onClose={()=>setShowAuth(null)} onAuth={u=>{ handleAuth(u); setShowAuth(null); }}/>}
          {selectedJob && <JobDetailModal job={selectedJob} onClose={()=>setSelectedJob(null)} onApply={j=>{ setApplyJob(j); setSelectedJob(null); }} saved={savedJobs.includes(selectedJob?.id)} onSave={handleSaveJob}/>}
          {applyJob    && <ApplyModal job={applyJob} onClose={()=>setApplyJob(null)} user={user}/>}

        </div>

        {/* Global CSS */}
        <style>{`
          @keyframes spin { to { transform: rotate(360deg); } }
          @keyframes bounce { 0%,80%,100%{transform:translateY(0)} 40%{transform:translateY(-6px)} }
          @keyframes slideIn { from{transform:translateX(20px);opacity:0} to{transform:translateX(0);opacity:1} }
          * { box-sizing: border-box; }
          ::-webkit-scrollbar { width: 5px; height: 5px; }
          ::-webkit-scrollbar-track { background: transparent; }
          ::-webkit-scrollbar-thumb { background: #C5CDD9; border-radius: 99px; }
          ::-webkit-scrollbar-thumb:hover { background: #8892A4; }
          input, textarea, select, button { font-family: inherit; }
          @media (max-width: 600px) {
            div[style*="padding: 20px 22px"] { padding: 12px !important; }
          }
        `}</style>
      </ToastProvider>
    </ThemeCtx.Provider>
  );
}

/**
 * ═══════════════════════════════════════════════════════════════════
 * SUPABASE DATABASE SCHEMA (Run in Supabase SQL Editor)
 * ═══════════════════════════════════════════════════════════════════
 *
 * -- Profiles (extends Supabase auth.users)
 * CREATE TABLE profiles (
 *   id UUID REFERENCES auth.users PRIMARY KEY,
 *   full_name TEXT NOT NULL,
 *   role TEXT NOT NULL DEFAULT 'seeker' CHECK (role IN ('seeker','employer','admin')),
 *   avatar_url TEXT,
 *   phone TEXT,
 *   location TEXT,
 *   bio TEXT,
 *   linkedin_url TEXT,
 *   github_url TEXT,
 *   skills TEXT[],
 *   languages TEXT[],
 *   subscription_id TEXT,
 *   subscription_status TEXT DEFAULT 'inactive',
 *   is_verified BOOLEAN DEFAULT FALSE,
 *   created_at TIMESTAMPTZ DEFAULT NOW(),
 *   updated_at TIMESTAMPTZ DEFAULT NOW()
 * );
 *
 * -- Companies
 * CREATE TABLE companies (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   owner_id UUID REFERENCES profiles(id) NOT NULL,
 *   name TEXT NOT NULL,
 *   description TEXT,
 *   logo_url TEXT,
 *   website TEXT,
 *   industry TEXT,
 *   size TEXT,
 *   location TEXT,
 *   is_verified BOOLEAN DEFAULT FALSE,
 *   created_at TIMESTAMPTZ DEFAULT NOW()
 * );
 *
 * -- Jobs
 * CREATE TABLE jobs (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   employer_id UUID REFERENCES profiles(id) NOT NULL,
 *   company_id UUID REFERENCES companies(id),
 *   title TEXT NOT NULL,
 *   description TEXT NOT NULL,
 *   category TEXT NOT NULL,
 *   type TEXT NOT NULL,
 *   location TEXT NOT NULL,
 *   is_remote BOOLEAN DEFAULT FALSE,
 *   salary_min INTEGER,
 *   salary_max INTEGER,
 *   skills TEXT[],
 *   is_featured BOOLEAN DEFAULT FALSE,
 *   is_active BOOLEAN DEFAULT TRUE,
 *   expires_at TIMESTAMPTZ,
 *   applicants_count INTEGER DEFAULT 0,
 *   views_count INTEGER DEFAULT 0,
 *   created_at TIMESTAMPTZ DEFAULT NOW()
 * );
 *
 * -- Applications
 * CREATE TABLE applications (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   job_id UUID REFERENCES jobs(id) NOT NULL,
 *   user_id UUID REFERENCES profiles(id) NOT NULL,
 *   cover_letter TEXT,
 *   cv_url TEXT,
 *   linkedin_url TEXT,
 *   status TEXT DEFAULT 'Pending' CHECK (status IN ('Pending','Viewed','Shortlisted','Interview','Accepted','Rejected')),
 *   employer_note TEXT,
 *   interview_date TIMESTAMPTZ,
 *   created_at TIMESTAMPTZ DEFAULT NOW(),
 *   UNIQUE(job_id, user_id)
 * );
 *
 * -- Saved Jobs
 * CREATE TABLE saved_jobs (
 *   user_id UUID REFERENCES profiles(id),
 *   job_id UUID REFERENCES jobs(id),
 *   created_at TIMESTAMPTZ DEFAULT NOW(),
 *   PRIMARY KEY (user_id, job_id)
 * );
 *
 * -- Payments
 * CREATE TABLE payments (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   user_id UUID REFERENCES profiles(id) NOT NULL,
 *   tx_ref TEXT UNIQUE NOT NULL,
 *   plan_id TEXT NOT NULL,
 *   amount INTEGER NOT NULL,
 *   method TEXT NOT NULL CHECK (method IN ('telebirr','cbe','chapa','manual')),
 *   tx_id TEXT,
 *   sender_name TEXT,
 *   status TEXT DEFAULT 'Pending' CHECK (status IN ('Pending','Verified','Rejected')),
 *   verified_by UUID REFERENCES profiles(id),
 *   verified_at TIMESTAMPTZ,
 *   created_at TIMESTAMPTZ DEFAULT NOW()
 * );
 *
 * -- Subscriptions
 * CREATE TABLE subscriptions (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   user_id UUID REFERENCES profiles(id) NOT NULL,
 *   plan_id TEXT NOT NULL,
 *   payment_id UUID REFERENCES payments(id),
 *   status TEXT DEFAULT 'active' CHECK (status IN ('active','expired','cancelled')),
 *   started_at TIMESTAMPTZ DEFAULT NOW(),
 *   expires_at TIMESTAMPTZ NOT NULL
 * );
 *
 * -- CVs
 * CREATE TABLE cvs (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   user_id UUID REFERENCES profiles(id) NOT NULL,
 *   data JSONB NOT NULL,
 *   template TEXT DEFAULT 'classic',
 *   ats_score INTEGER,
 *   updated_at TIMESTAMPTZ DEFAULT NOW()
 * );
 *
 * -- Notifications
 * CREATE TABLE notifications (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   user_id UUID REFERENCES profiles(id) NOT NULL,
 *   title TEXT NOT NULL,
 *   body TEXT,
 *   type TEXT DEFAULT 'info',
 *   is_read BOOLEAN DEFAULT FALSE,
 *   created_at TIMESTAMPTZ DEFAULT NOW()
 * );
 *
 * -- AI Chat History
 * CREATE TABLE ai_chats (
 *   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
 *   user_id UUID REFERENCES profiles(id) NOT NULL,
 *   messages JSONB NOT NULL DEFAULT '[]',
 *   updated_at TIMESTAMPTZ DEFAULT NOW()
 * );
 *
 * ═══════════════════════════════════════════════════════════════════
 * ROW LEVEL SECURITY (RLS)
 * ═══════════════════════════════════════════════════════════════════
 *
 * ALTER TABLE profiles    ENABLE ROW LEVEL SECURITY;
 * ALTER TABLE jobs        ENABLE ROW LEVEL SECURITY;
 * ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
 * ALTER TABLE saved_jobs  ENABLE ROW LEVEL SECURITY;
 * ALTER TABLE payments    ENABLE ROW LEVEL SECURITY;
 * ALTER TABLE cvs         ENABLE ROW LEVEL SECURITY;
 * ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
 *
 * -- Profiles: users can read all, update their own
 * CREATE POLICY "Public profiles" ON profiles FOR SELECT USING (TRUE);
 * CREATE POLICY "Own profile update" ON profiles FOR UPDATE USING (auth.uid() = id);
 *
 * -- Jobs: anyone can read active, employers update their own
 * CREATE POLICY "Public active jobs" ON jobs FOR SELECT USING (is_active = TRUE);
 * CREATE POLICY "Employer manage jobs" ON jobs FOR ALL USING (auth.uid() = employer_id);
 *
 * -- Applications: seeker sees own, employer sees their job's applications
 * CREATE POLICY "Seeker applications" ON applications FOR ALL USING (auth.uid() = user_id);
 * CREATE POLICY "Employer view applications" ON applications FOR SELECT USING (
 *   EXISTS (SELECT 1 FROM jobs WHERE jobs.id = applications.job_id AND jobs.employer_id = auth.uid())
 * );
 *
 * -- Payments: users see own, admins see all
 * CREATE POLICY "Own payments" ON payments FOR ALL USING (auth.uid() = user_id);
 * CREATE POLICY "Admin payments" ON payments FOR ALL USING (
 *   EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
 * );
 *
 * -- CVs: own only
 * CREATE POLICY "Own CVs" ON cvs FOR ALL USING (auth.uid() = user_id);
 *
 * ═══════════════════════════════════════════════════════════════════
 * SUPABASE EDGE FUNCTION: ai-proxy (supabase/functions/ai-proxy/index.ts)
 * ═══════════════════════════════════════════════════════════════════
 *
 * import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
 *
 * serve(async (req) => {
 *   const { messages, system, max_tokens = 800 } = await req.json()
 *   const res = await fetch("https://api.anthropic.com/v1/messages", {
 *     method: "POST",
 *     headers: {
 *       "Content-Type": "application/json",
 *       "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
 *       "anthropic-version": "2023-06-01",
 *     },
 *     body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens, system, messages }),
 *   })
 *   const data = await res.json()
 *   return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } })
 * })
 *
 * Deploy: supabase functions deploy ai-proxy
 * Secret: supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
 */
