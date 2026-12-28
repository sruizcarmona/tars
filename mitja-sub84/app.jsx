const { useEffect, useMemo, useRef, useState } = React;

const LOG_KEY = "mitjaSub84.log.v1";
const CHECK_KEY = "mitjaSub84.racechecklist.v1";

/* ---------------- helpers ---------------- */

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function safeJsonParse(raw, fallback) {
  try {
    const v = JSON.parse(raw);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatDay(iso) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function daysBetween(aIso, bIso) {
  const a = new Date(`${aIso}T00:00:00`);
  const b = new Date(`${bIso}T00:00:00`);
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/* "45:30" -> 2730 ; "1:52:30" -> 6750 ; "45" -> 2700 (bare number = minutes) */
function parseTimeToSeconds(str) {
  const s = String(str == null ? "" : str).trim();
  if (!s) return null;
  const parts = s.split(":").map((p) => p.trim());
  if (parts.some((p) => p === "" || isNaN(Number(p)))) return null;
  const n = parts.map(Number);
  if (n.length === 3) return n[0] * 3600 + n[1] * 60 + n[2];
  if (n.length === 2) return n[0] * 60 + n[1];
  if (n.length === 1) return n[0] * 60;
  return null;
}

function formatClock(totalSeconds) {
  const t = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${m}:${pad2(s)}`;
}

function formatPace(secPerKm) {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return "—";
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  if (s === 60) return `${m + 1}:00`;
  return `${m}:${pad2(s)}`;
}

function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

function typeBadgeClass(type) {
  const t = String(type || "").toLowerCase();
  if (t === "long") return "bg-emerald-500/15 text-emerald-100 ring-1 ring-emerald-400/30";
  if (t === "tempo") return "bg-amber-500/15 text-amber-100 ring-1 ring-amber-400/30";
  if (t === "intervals") return "bg-rose-500/15 text-rose-100 ring-1 ring-rose-400/30";
  if (t === "easy") return "bg-sky-500/15 text-sky-100 ring-1 ring-sky-400/30";
  if (t === "strides") return "bg-violet-500/15 text-violet-100 ring-1 ring-violet-400/30";
  if (t === "race") return "bg-fuchsia-500/15 text-fuchsia-100 ring-1 ring-fuchsia-400/30";
  if (t === "hills") return "bg-lime-500/15 text-lime-100 ring-1 ring-lime-400/30";
  if (t === "cross") return "bg-cyan-500/15 text-cyan-100 ring-1 ring-cyan-400/30";
  return "bg-slate-500/15 text-slate-100 ring-1 ring-slate-400/30";
}

function paceDelta(loggedPace, targetPace) {
  if (!Number.isFinite(loggedPace) || !Number.isFinite(targetPace)) return null;
  const d = Math.round(loggedPace - targetPace);
  return d;
}

/* ---------------- small components ---------------- */

function ProgressRing({ value, label }) {
  const v = clamp(value, 0, 100);
  const r = 44;
  const c = 2 * Math.PI * r;
  const dash = (v / 100) * c;
  const color =
    v >= 75 ? "stroke-emerald-400" : v >= 50 ? "stroke-amber-400" : "stroke-rose-400";
  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 120 120" className="h-28 w-28 -rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="10" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          className={color}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c - dash}`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="text-center">
          <div className="text-2xl font-semibold tabular-nums">{Math.round(v)}%</div>
          <div className="text-[11px] text-slate-300">{label}</div>
        </div>
      </div>
    </div>
  );
}

function CountdownCard({ plan }) {
  const target = useMemo(() => {
    const d = plan?.athlete?.race_date;
    const t = plan?.athlete?.race_start || "00:00";
    if (!d) return null;
    const dt = new Date(`${d}T${t}:00`);
    return isNaN(dt.getTime()) ? null : dt;
  }, [plan]);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const diff = target ? target.getTime() - now.getTime() : 0;
  const t = formatCountdown(diff);
  const done = diff <= 0;

  return (
    <div className="rounded-2xl bg-gradient-to-br from-slate-900/80 to-slate-900/40 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
      <div className="text-sm text-slate-300">Countdown to the start line</div>
      <div className="text-lg font-semibold leading-tight">
        {plan?.athlete?.race_date ? formatDay(plan.athlete.race_date) : "—"}
        <span className="text-slate-400 font-normal">
          {" "}
          · {plan?.athlete?.race_start || "—"}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {[
          ["Days", t.days],
          ["Hours", t.hours],
          ["Min", t.minutes],
          ["Sec", t.seconds],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-slate-950/60 ring-1 ring-white/10 px-2 py-2 text-center">
            <div className="text-xl font-semibold tabular-nums">{done ? "0" : v}</div>
            <div className="text-[11px] text-slate-300">{k}</div>
          </div>
        ))}
      </div>
      <div className="mt-3 text-sm text-slate-300">
        {done
          ? "It's race day. Three gears: 4:12 up, 3:54 rolling, 3:36 down."
          : "Target 1:24:24. Three gears, not even splits."}
      </div>
    </div>
  );
}

function NextUpCard({ sessions, log }) {
  const now = todayISO();
  const upcoming = sessions
    .filter((s) => !(log[s.id] && log[s.id].done))
    .filter((s) => s.date >= now)
    .sort((a, b) => a.date.localeCompare(b.date));

  const next = upcoming[0];
  const n = next ? daysBetween(now, next.date) : null;

  return (
    <div className="rounded-2xl bg-slate-900/70 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
      <div className="text-sm text-slate-300">Next up</div>
      {next ? (
        <>
          <div className="mt-1 text-lg font-semibold leading-tight">{next.title}</div>
          <div className="mt-1 text-sm text-slate-300">
            {formatDay(next.date)}
            {n != null && n > 0 ? ` · in ${n} day${n === 1 ? "" : "s"}` : " · today"}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <span className={`text-xs rounded-full px-2 py-1 ${typeBadgeClass(next.type)}`}>
              {next.type}
            </span>
            {next.target_pace ? (
              <span className="text-xs rounded-full px-2 py-1 bg-white/5 ring-1 ring-white/10 text-slate-200">
                {next.target_pace}
              </span>
            ) : null}
          </div>
          <div className="mt-3 text-sm text-slate-300">{next.detail}</div>
        </>
      ) : (
        <div className="mt-1 text-sm text-slate-300">
          Nothing left on the calendar. Go and get it.
        </div>
      )}
    </div>
  );
}

function PaceChip({ value }) {
  if (!value) return null;
  return (
    <span className="text-xs rounded-full px-2 py-1 bg-white/5 ring-1 ring-white/10 text-slate-200 tabular-nums">
      target {value}
    </span>
  );
}

function SessionRow({ session, entry, onToggle, onField }) {
  const [open, setOpen] = useState(false);
  const done = !!entry.done;

  const timeSec = parseTimeToSeconds(entry.time);
  const km = Number(entry.km) > 0 ? Number(entry.km) : null;
  const pace = timeSec && km ? timeSec / km : null;
  const target = session.target_pace_sec;
  const delta = pace ? paceDelta(pace, target) : null;

  const hasLog = !!(entry.time || entry.km || entry.note);

  return (
    <div className={`px-4 py-3 transition-colors ${done ? "bg-emerald-500/[0.04]" : ""}`}>
      <div className="flex gap-3 items-start">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 accent-emerald-400 shrink-0"
          checked={done}
          onChange={() => onToggle(session.id)}
          aria-label={`Mark ${session.title} done`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-xs rounded-full px-2 py-1 ${typeBadgeClass(session.type)}`}>
              {session.type}
            </span>
            <div
              className={`font-semibold ${
                done ? "text-slate-300 line-through decoration-white/20" : "text-slate-100"
              }`}
            >
              {session.title}
            </div>
            {session.priority === "key" ? (
              <span className="text-xs rounded-full px-2 py-1 bg-amber-400/10 ring-1 ring-amber-300/30 text-amber-100">
                key
              </span>
            ) : null}
          </div>

          <div className={`mt-1 text-sm ${done ? "text-slate-400" : "text-slate-300"}`}>
            {session.detail}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400 tabular-nums">{formatDay(session.date)}</span>
            <PaceChip value={session.target_pace} />
            {session.distance_km ? (
              <span className="text-xs text-slate-400 tabular-nums">{session.distance_km} km</span>
            ) : null}
            {session.duration_min ? (
              <span className="text-xs text-slate-400 tabular-nums">{session.duration_min} min</span>
            ) : null}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="text-xs rounded-full px-2 py-1 bg-white/5 hover:bg-white/10 ring-1 ring-white/10 text-slate-200 transition-colors"
            >
              {open ? "Hide log" : hasLog ? "Edit log" : "Log result"}
            </button>
            {pace ? (
              <span className="text-xs rounded-full px-2 py-1 bg-slate-950/60 ring-1 ring-white/10 text-slate-100 tabular-nums">
                {formatPace(pace)}/km
                {delta != null ? (
                  <span className={delta <= 0 ? " text-emerald-300" : " text-rose-300"}>
                    {" "}
                    {delta <= 0 ? "" : "+"}
                    {delta}s
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>

          {session.why ? (
            <div className="mt-2 rounded-xl bg-white/[0.03] ring-1 ring-white/10 px-3 py-2 text-xs text-slate-300">
              <span className="text-slate-400">Why it matters: </span>
              {session.why}
            </div>
          ) : null}

          {open ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-[120px_120px_1fr]">
              <div>
                <div className="text-[11px] text-slate-400 mb-1">Time (h:mm:ss)</div>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="45:30"
                  value={entry.time || ""}
                  onChange={(e) => onField(session.id, "time", e.target.value)}
                  className="w-full rounded-xl bg-slate-950/60 ring-1 ring-white/10 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-emerald-400/40"
                />
              </div>
              <div>
                <div className="text-[11px] text-slate-400 mb-1">Distance (km)</div>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="14"
                  value={entry.km || ""}
                  onChange={(e) => onField(session.id, "km", e.target.value)}
                  className="w-full rounded-xl bg-slate-950/60 ring-1 ring-white/10 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-emerald-400/40"
                />
              </div>
              <div>
                <div className="text-[11px] text-slate-400 mb-1">How did it feel?</div>
                <input
                  type="text"
                  placeholder="Legs heavy, held pace fine…"
                  value={entry.note || ""}
                  onChange={(e) => onField(session.id, "note", e.target.value)}
                  className="w-full rounded-xl bg-slate-950/60 ring-1 ring-white/10 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-emerald-400/40"
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RaceDayCard({ plan, checked, onToggleCheck }) {
  const rd = plan?.race_day;
  if (!rd) return null;
  return (
    <div className="rounded-2xl bg-slate-900/70 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
      <div className="text-lg font-semibold">Race day</div>

      <div className="mt-3 text-sm font-semibold text-slate-100">Pacing</div>
      <div className="mt-2 grid gap-2">
        {(rd.pacing_splits || []).map((s) => (
          <div key={s.segment} className="rounded-xl bg-white/5 ring-1 ring-white/10 px-3 py-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-200">{s.segment}</span>
              <span className="text-sm font-semibold tabular-nums text-slate-100">{s.pace}</span>
            </div>
            <div className="text-xs text-slate-400 mt-1">{s.note}</div>
          </div>
        ))}
      </div>
      {rd.pacing_note ? (
        <div className="mt-2 text-xs text-slate-400">{rd.pacing_note}</div>
      ) : null}

      {rd.breakfast ? (
        <>
          <div className="mt-4 text-sm font-semibold text-slate-100">Breakfast</div>
          <div className="text-xs text-slate-400">{rd.breakfast.title}</div>
          <ul className="mt-2 space-y-1 text-sm text-slate-200 list-disc pl-5">
            {(rd.breakfast.items || []).map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
          <div className="mt-2 text-xs text-slate-400">{rd.breakfast.note}</div>
        </>
      ) : null}

      <div className="mt-4 text-sm font-semibold text-slate-100">During the race</div>
      <ul className="mt-2 space-y-1 text-sm text-slate-200 list-disc pl-5">
        {(rd.during || []).map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>

      <div className="mt-4 text-sm font-semibold text-slate-100">Checklist</div>
      <div className="mt-2 grid gap-2">
        {(rd.checklist || []).map((label, idx) => {
          const on = !!checked[idx];
          return (
            <label key={label} className="flex gap-3 items-start cursor-pointer text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-emerald-400 shrink-0"
                checked={on}
                onChange={() => onToggleCheck(idx)}
              />
              <span className={on ? "text-slate-400 line-through decoration-white/20" : "text-slate-200"}>
                {label}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function CourseCard({ plan }) {
  const c = plan?.course;
  if (!c) return null;
  return (
    <div className="rounded-2xl bg-slate-900/70 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-sm text-slate-300">The course</div>
        <div className="text-xs text-slate-400 tabular-nums">
          {c.distance_km} km · {c.gain_m} m up · net {c.net_m} m
        </div>
      </div>
      <div className="mt-1 text-lg font-semibold leading-tight">{c.name}</div>
      <div className="mt-2 text-sm text-slate-300">{c.summary}</div>
      <div className="mt-3 grid gap-2">
        {(c.segments || []).map((s) => (
          <div key={s.seg} className="rounded-xl bg-white/5 ring-1 ring-white/10 px-3 py-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-200">{s.seg}</span>
              <span className="text-sm font-semibold tabular-nums text-slate-100">{s.gear}</span>
            </div>
            <div className="text-xs text-slate-400 mt-1">{s.terrain}</div>
          </div>
        ))}
      </div>
      <div className="mt-3 text-xs text-slate-400">{c.start}</div>
      <div className="mt-1 text-xs text-slate-400">Aid: {c.aid_stations}</div>
      <div className="mt-2 rounded-xl bg-amber-500/10 ring-1 ring-amber-400/20 px-3 py-2 text-xs text-amber-100">
        {c.hazards}
      </div>
    </div>
  );
}

function StrategyCard({ plan }) {
  const list = plan?.strategy;
  if (!list || !list.length) return null;
  return (
    <div className="rounded-2xl bg-slate-900/70 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
      <div className="text-lg font-semibold">Race strategy — how to run this course</div>
      <ul className="mt-2 space-y-2 text-sm text-slate-200 list-disc pl-5">
        {list.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- main ---------------- */

function App() {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);

  const [log, setLog] = useState(() =>
    safeJsonParse(localStorage.getItem(LOG_KEY), {}) || {}
  );
  const [checked, setChecked] = useState(() =>
    safeJsonParse(localStorage.getItem(CHECK_KEY), {}) || {}
  );

  const saveTimer = useRef(null);
  useEffect(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      localStorage.setItem(LOG_KEY, JSON.stringify(log));
    }, 120);
    return () => clearTimeout(saveTimer.current);
  }, [log]);

  useEffect(() => {
    clearTimeout(saveTimer.current);
    localStorage.setItem(CHECK_KEY, JSON.stringify(checked));
  }, [checked]);

  useEffect(() => {
    let cancelled = false;
    fetch("./training_plan.json", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load training_plan.json (HTTP ${r.status})`);
        return r.json();
      })
      .then((json) => {
        if (cancelled) return;
        setPlan(json);
        setError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String((e && e.message) || e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sessions = plan?.sessions || [];
  const phases = plan?.phases || [];

  const summary = useMemo(() => {
    const total = sessions.length;
    const done = sessions.filter((s) => log[s.id] && log[s.id].done).length;

    const keySessions = sessions.filter((s) => s.priority === "key");
    const keyDone = keySessions.filter((s) => log[s.id] && log[s.id].done).length;

    const longDone = sessions.filter(
      (s) => s.type === "Long" && s.distance_km && log[s.id] && log[s.id].done
    );
    const longest = longDone.length ? Math.max(...longDone.map((s) => s.distance_km)) : 0;

    const sessionRatio = total ? done / total : 0;
    const keyRatio = keySessions.length ? keyDone / keySessions.length : 0;
    const longRatio = clamp(longest / 16, 0, 1);

    const score = clamp(35 * sessionRatio + 40 * keyRatio + 25 * longRatio, 0, 100);
    const label = score >= 75 ? "On track" : score >= 50 ? "Building" : "Early";

    return { total, done, keyTotal: keySessions.length, keyDone, longest, score, label };
  }, [sessions, log]);

  function onToggle(id) {
    setLog((prev) => {
      const cur = prev[id] || {};
      return { ...prev, [id]: { ...cur, done: !cur.done } };
    });
  }

  function onField(id, field, value) {
    setLog((prev) => {
      const cur = prev[id] || {};
      return { ...prev, [id]: { ...cur, [field]: value } };
    });
  }

  function onReset() {
    if (!window.confirm("Clear every checkmark and logged result? This cannot be undone.")) return;
    localStorage.removeItem(LOG_KEY);
    localStorage.removeItem(CHECK_KEY);
    setLog({});
    setChecked({});
  }

  function onExport() {
    const payload = {
      app: "mitja-sub84",
      exported_at: new Date().toISOString(),
      log,
      checked,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mitja-sub84-progress.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function onImportFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = safeJsonParse(String(reader.result), null);
      if (!parsed || typeof parsed !== "object") {
        window.alert("That file doesn't look like a Mitja progress backup.");
        return;
      }
      if (parsed.log && typeof parsed.log === "object") setLog(parsed.log);
      if (parsed.checked && typeof parsed.checked === "object") setChecked(parsed.checked);
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  const grouped = useMemo(() => {
    return phases.map((p) => ({
      phase: p,
      items: sessions
        .filter((s) => s.phase === p.id)
        .sort((a, b) => a.date.localeCompare(b.date)),
    }));
  }, [phases, sessions]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="text-sm text-slate-300">
              La Mitja de Granollers · 24 January 2027 · 10:30 start · target sub 1:24:24
            </div>
            <div className="text-2xl sm:text-3xl font-semibold tracking-tight">La Mitja — Sub 1:24</div>
            <div className="mt-1 text-sm text-slate-300">
              Sessions done:{" "}
              <span className="font-semibold text-slate-100 tabular-nums">
                {summary.done}/{summary.total}
              </span>
              <span className="text-slate-500"> · </span>
              key sessions:{" "}
              <span className="font-semibold text-slate-100 tabular-nums">
                {summary.keyDone}/{summary.keyTotal}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <a
              href="./plan.html"
              className="rounded-xl bg-white/5 hover:bg-white/10 ring-1 ring-white/10 px-3 py-2 text-sm text-slate-100 transition-colors"
            >
              Full plan
            </a>
            <button
              type="button"
              onClick={onExport}
              className="rounded-xl bg-white/5 hover:bg-white/10 ring-1 ring-white/10 px-3 py-2 text-sm text-slate-100 transition-colors"
            >
              Export
            </button>
            <label className="rounded-xl bg-white/5 hover:bg-white/10 ring-1 ring-white/10 px-3 py-2 text-sm text-slate-100 transition-colors cursor-pointer">
              Import
              <input type="file" accept="application/json,.json" className="hidden" onChange={onImportFile} />
            </label>
            <button
              type="button"
              onClick={onReset}
              className="rounded-xl bg-white/5 hover:bg-white/10 ring-1 ring-white/10 px-3 py-2 text-sm text-slate-100 transition-colors"
            >
              Reset
            </button>
          </div>
        </div>

        {error ? (
          <div className="mt-6 rounded-2xl bg-rose-500/10 ring-1 ring-rose-400/20 p-4 text-rose-100">
            <div className="font-semibold">Couldn't load `training_plan.json`</div>
            <div className="mt-1 text-sm text-rose-100/90">{error}</div>
          </div>
        ) : null}

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-5">
          <div className="space-y-5">
            {grouped.map(({ phase, items }) => {
              const doneCount = items.filter((s) => log[s.id] && log[s.id].done).length;
              return (
                <div
                  key={phase.id}
                  className="rounded-2xl bg-slate-900/70 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 overflow-hidden"
                >
                  <div className="px-4 py-3 bg-slate-950/40">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-lg font-semibold">{phase.name}</span>
                          <span className="text-xs rounded-full bg-emerald-500/10 ring-1 ring-emerald-400/20 px-2 py-1 text-emerald-100">
                            {phase.date_range}
                          </span>
                        </div>
                        {phase.focus ? (
                          <div className="mt-1 text-sm text-slate-300">{phase.focus}</div>
                        ) : null}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs text-slate-300">Completed</div>
                        <div className="text-sm font-semibold tabular-nums">
                          {doneCount}/{items.length}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="divide-y divide-white/5">
                    {items.map((s) => (
                      <SessionRow
                        key={s.id}
                        session={s}
                        entry={log[s.id] || {}}
                        onToggle={onToggle}
                        onField={onField}
                      />
                    ))}
                  </div>
                </div>
              );
            })}

            <StrategyCard plan={plan} />

            {plan ? (
              <div className="rounded-2xl bg-slate-900/40 ring-1 ring-white/10 p-4 text-xs text-slate-400">
                {plan.nutrition ? (
                  <>
                    <div className="text-sm font-semibold text-slate-100">
                      Nutrition — background reference
                    </div>
                    <div className="mt-2">{plan.nutrition.note}</div>
                    <div className="mt-2">
                      <span className="text-slate-300">TDEE: </span>
                      {plan.nutrition.tdee}
                    </div>
                    <div className="mt-1">
                      <span className="text-slate-300">Daily: </span>
                      {plan.nutrition.daily}
                    </div>
                    <div className="mt-1">
                      <span className="text-slate-300">Race week: </span>
                      {plan.nutrition.race_week}
                    </div>
                    {plan.nutrition.tips ? (
                      <ul className="mt-2 space-y-1 list-disc pl-5">
                        {plan.nutrition.tips.map((t) => (
                          <li key={t}>{t}</li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="mt-2 rounded-xl bg-amber-500/10 ring-1 ring-amber-400/20 px-3 py-2 text-amber-100">
                      {plan.nutrition.flag}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="space-y-4 lg:sticky lg:top-6 h-fit">
            <CountdownCard plan={plan} />

            <div className="rounded-2xl bg-slate-900/60 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-sm text-slate-300">Readiness</div>
                  <div className="text-lg font-semibold leading-tight">
                    Longest long run:{" "}
                    <span className="tabular-nums">{summary.longest || 0} km</span>
                  </div>
                  <div className="mt-1 text-sm text-slate-300">
                    Key sessions:{" "}
                    <span className="font-semibold text-slate-100 tabular-nums">
                      {summary.keyDone}/{summary.keyTotal}
                    </span>
                  </div>
                  <div className="text-sm text-slate-300">
                    All sessions:{" "}
                    <span className="font-semibold text-slate-100 tabular-nums">
                      {summary.done}/{summary.total}
                    </span>
                  </div>
                </div>
                <ProgressRing value={summary.score} label={summary.label} />
              </div>
              <div className="mt-3 text-xs text-slate-400">
                Weighted from sessions completed, key sessions done, and progress toward the 16 km
                long run.
              </div>
            </div>

            <NextUpCard sessions={sessions} log={log} />

            <CourseCard plan={plan} />

            <div className="rounded-2xl bg-slate-900/70 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
              <div className="text-sm text-slate-300">Runner</div>
              <div className="mt-2 grid gap-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-300">Goal</span>
                  <span className="font-semibold">{plan?.athlete?.goal_time || "—"}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-300">Goal pace</span>
                  <span className="font-semibold">{plan?.athlete?.goal_pace || "—"}</span>
                </div>
                <div className="pt-2 mt-2 border-t border-white/10">
                  <div className="text-xs text-slate-400">Benchmarks</div>
                  {plan?.athlete?.benchmarks
                    ? Object.entries(plan.athlete.benchmarks).map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-3 mt-1">
                          <span className="text-slate-300">{k.replace(/_/g, " ")}</span>
                          <span className="font-semibold text-right">{v}</span>
                        </div>
                      ))
                    : null}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/70 shadow-lg shadow-slate-900/40 ring-1 ring-white/10 p-4">
              <div className="text-sm text-slate-300">Training paces</div>
              <div className="mt-2 grid gap-2">
                {(plan?.paces || []).map((p) => (
                  <div key={p.label} className="rounded-xl bg-white/5 ring-1 ring-white/10 px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm text-slate-200">{p.label}</span>
                      <span className="text-sm font-semibold tabular-nums text-slate-100">
                        {p.value}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1">{p.note}</div>
                  </div>
                ))}
              </div>
            </div>

            <RaceDayCard plan={plan} checked={checked} onToggleCheck={(i) =>
              setChecked((prev) => ({ ...prev, [i]: !prev[i] }))
            } />

            <div className="rounded-2xl bg-slate-900/40 ring-1 ring-white/10 p-4 text-xs text-slate-400">
              Everything is saved locally in this browser (LocalStorage). Nothing is uploaded.
              Opening this page on another device won't sync — use <span className="text-slate-300">Export</span>{" "}
              and <span className="text-slate-300">Import</span> to move your progress across.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const rootEl = document.getElementById("root");
if (ReactDOM.createRoot) {
  ReactDOM.createRoot(rootEl).render(<App />);
} else {
  ReactDOM.render(<App />, rootEl);
}
