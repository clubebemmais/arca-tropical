// Calculo da folha de ponto (horario de Brasilia).
// Regras: as marcacoes do dia sao pareadas na ordem (entrada/saida); a jornada prevista vem da ficha do
// colaborador por dia da semana; variacao de ate "tolerance_min" no dia nao gera saldo; dias com abono, folga,
// atestado, ferias ou feriado nao geram debito; dias antes da admissao nao contam.
const TZ = 'America/Sao_Paulo';
const fmtParts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function local(d) {
  const p = Object.fromEntries(fmtParts.formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute), hhmm: `${p.hour}:${p.minute}` };
}
const MARK_LABELS = ['Entrada', 'Saída para intervalo', 'Volta do intervalo', 'Saída'];
const markLabel = (i, n) => (i < 4 ? MARK_LABELS[i] : i % 2 === 0 ? 'Entrada (extra)' : 'Saída (extra)');
const hm = (m) => { const s = m < 0 ? '-' : ''; m = Math.abs(Math.round(m)); return `${s}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const NOTE_NAMES = { abono: 'Abono', folga: 'Folga', atestado: 'Atestado', ferias: 'Férias', feriado: 'Feriado' };

/**
 * @param profile { schedule, start_time, tolerance_min, admission_date }
 * @param entries [{ id, at, source, note }] somente as validas (nao anuladas)
 * @param notes   Map day -> { kind, note }
 * @param month   'YYYY-MM'
 * @param now     Date
 */
function compute(profile, entries, notes, month, now = new Date()) {
  const today = local(now).day;
  const byDay = new Map();
  for (const e of [...entries].sort((a, b) => new Date(a.at) - new Date(b.at))) {
    const l = local(e.at);
    if (!byDay.has(l.day)) byDay.set(l.day, []);
    byDay.get(l.day).push({ id: e.id, hhmm: l.hhmm, min: l.min, source: e.source, note: e.note, ...(e.lat != null ? { lat: Number(e.lat), lng: Number(e.lng), acc: e.accuracy_m } : {}) });
  }
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const sched = profile.schedule || {};
  const tol = Number(profile.tolerance_min ?? 10);
  const start = profile.start_time ? Number(profile.start_time.slice(0, 2)) * 60 + Number(profile.start_time.slice(3, 5)) : null;
  const adm = profile.admission_date ? String(profile.admission_date).slice(0, 10) : null;
  const days = [];
  const tot = { worked: 0, expected: 0, balance: 0, extra: 0, debt: 0, absences: 0, incomplete: 0, late_days: 0, late_min: 0, worked_days: 0 };
  for (let d = 1; d <= last; d++) {
    const day = `${month}-${String(d).padStart(2, '0')}`;
    const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
    const marks = byDay.get(day) || [];
    const note = notes.get(day) || null;
    const future = day > today;
    let expected = Number(sched[wd] ?? 0);
    if (note || (adm && day < adm)) expected = 0;
    let worked = 0;
    for (let i = 0; i + 1 < marks.length; i += 2) worked += Math.max(0, marks[i + 1].min - marks[i].min);
    const open = marks.length % 2 === 1;
    const isToday = day === today;
    const late = start != null && expected > 0 && marks.length && marks[0].min - start > tol ? marks[0].min - start : 0;
    let status, balance = 0, counted = false;
    if (future) status = 'future';
    else if (note) { status = 'note'; counted = true; balance = 0; }
    else if (isToday && (open || !marks.length)) status = marks.length ? 'working' : 'pending';
    else if (!marks.length) { status = expected > 0 ? 'absent' : 'off'; counted = true; balance = -expected; }
    else if (open) { status = 'incomplete'; counted = true; balance = 0; }
    else {
      counted = true;
      const diff = worked - expected;
      balance = Math.abs(diff) <= tol ? 0 : diff;
      status = balance > 0 ? 'extra' : balance < 0 ? 'debt' : 'ok';
    }
    if (counted) {
      tot.worked += worked; tot.expected += expected; tot.balance += balance;
      if (balance > 0) tot.extra += balance; else tot.debt -= balance;
      if (status === 'absent') tot.absences++;
      if (status === 'incomplete') tot.incomplete++;
      if (marks.length) tot.worked_days++;
      if (late) { tot.late_days++; tot.late_min += late; }
    }
    days.push({ day, weekday: wd, marks: marks.map((x, i) => ({ ...x, label: markLabel(i) })), worked, expected: future ? Number(sched[wd] ?? 0) : expected,
      balance, status, late, note: note ? { ...note, label: NOTE_NAMES[note.kind] } : null });
  }
  return { month, days, totals: tot };
}

/** Proxima marcacao do dia (rotulo) a partir da quantidade ja registrada. */
const nextLabel = (count) => markLabel(count);
module.exports = { compute, local, hm, markLabel, nextLabel, NOTE_NAMES, TZ };
