const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const ts = require('../src/lib/timesheet');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

async function staff(s, role = 'cashier', extra = {}) {
  const em = `p${Date.now()}${Math.random().toString(36).slice(2, 6)}@l.com`;
  const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Func ' + role, email: em, role, ...extra })).data;
  let t = await h.login(em, op.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'FuncSenha2026x' });
  t = await h.login(em, 'FuncSenha2026x');
  return { token: t, id: op.id };
}

test('cálculo da folha: pares, tolerância, falta, incompleto, abono, atraso e admissão', () => {
  const at = (day, hhmm) => new Date(`${day}T${hhmm}:00-03:00`).toISOString();
  const prof = { schedule: { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 240 }, start_time: '08:00', tolerance_min: 10, admission_date: '2026-03-02' };
  const e = [
    // seg 02/03: 08:05-12:00 + 13:00-17:10 = 235+250 = 485 -> dentro da tolerancia
    { at: at('2026-03-02', '08:05') }, { at: at('2026-03-02', '12:00') }, { at: at('2026-03-02', '13:00') }, { at: at('2026-03-02', '17:10') },
    // ter 03/03: 08:30-12:00 + 13:00-19:00 = 210+360 = 570 -> +90, atraso 30
    { at: at('2026-03-03', '08:30') }, { at: at('2026-03-03', '12:00') }, { at: at('2026-03-03', '13:00') }, { at: at('2026-03-03', '19:00') },
    // qua 04/03: so uma marcacao -> incompleto
    { at: at('2026-03-04', '08:00') },
    // sab 07/03: 08:00-11:00 = 180 de 240 -> -60
    { at: at('2026-03-07', '08:00') }, { at: at('2026-03-07', '11:00') },
  ];
  const notes = new Map([['2026-03-06', { kind: 'atestado', note: 'consulta' }]]);
  const r = ts.compute(prof, e, notes, '2026-03', new Date('2026-03-09T20:00:00-03:00'));
  const D = Object.fromEntries(r.days.map((d) => [d.day, d]));
  assert.equal(D['2026-03-02'].status, 'ok'); assert.equal(D['2026-03-02'].worked, 485); assert.equal(D['2026-03-02'].balance, 0);
  assert.equal(D['2026-03-03'].status, 'extra'); assert.equal(D['2026-03-03'].balance, 90); assert.equal(D['2026-03-03'].late, 30);
  assert.equal(D['2026-03-04'].status, 'incomplete');
  assert.equal(D['2026-03-05'].status, 'absent'); assert.equal(D['2026-03-05'].balance, -480);
  assert.equal(D['2026-03-06'].status, 'note'); assert.equal(D['2026-03-06'].note.label, 'Atestado');
  assert.equal(D['2026-03-07'].balance, -60);
  assert.equal(D['2026-03-08'].status, 'off');
  assert.equal(D['2026-03-01'].expected, 0, 'antes da admissão');
  assert.equal(D['2026-03-09'].status, 'pending', 'hoje sem marcação ainda não é falta');
  assert.equal(D['2026-03-10'].status, 'future');
  assert.equal(r.totals.absences, 1); assert.equal(r.totals.incomplete, 1); assert.equal(r.totals.late_days, 1);
  assert.equal(r.totals.balance, 90 - 480 - 60);
  assert.equal(ts.hm(-125), '-02:05');
  assert.equal(D['2026-03-03'].marks[1].label, 'Saída para intervalo');
});

test('ponto: funcionário registra, comprovante, folha própria, pedido de ajuste e DP aprova', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const f = await staff(s, 'cashier');
  const g = await staff(s, 'manager', { permissions: ['hr.manage', 'sales.view'] });
  // funcionario
  let st = await api(f.token, 'GET', '/api/store/me/clock');
  assert.equal(st.status, 200); assert.equal(st.data.enabled, true); assert.equal(st.data.next, 'Entrada'); assert.equal(st.data.marks.length, 0);
  let m = await api(f.token, 'POST', '/api/store/me/clock', {});
  assert.equal(m.status, 201, JSON.stringify(m.data)); assert.equal(m.data.label, 'Entrada'); assert.ok(m.data.nsr >= 1); assert.equal(m.data.hash.length, 64);
  assert.equal((await api(f.token, 'POST', '/api/store/me/clock', {})).status, 409, 'evita marcação dupla');
  // forca 2a marcacao (simula passagem de tempo)
  await db.query("UPDATE time_entries SET at = at - interval '4 hours' WHERE id=$1", [m.data.id]);
  m = await api(f.token, 'POST', '/api/store/me/clock', { lat: -23.55, lng: -46.63, accuracy: 20 });
  assert.equal(m.data.label, 'Saída para intervalo');
  st = await api(f.token, 'GET', '/api/store/me/clock');
  assert.equal(st.data.marks.length, 2); assert.equal(st.data.next, 'Volta do intervalo');
  const rc = await api(f.token, 'GET', `/api/store/me/clock/${m.data.id}/receipt`);
  assert.equal(rc.status, 200); assert.equal(rc.data.nsr, m.data.nsr); assert.ok(rc.data.company);
  // cadeia de hash: cada NSR referencia o anterior
  const rows = (await db.query('SELECT nsr, hash FROM time_entries WHERE company_id=$1 ORDER BY nsr', [s.companyId])).rows;
  assert.deepEqual(rows.map((r) => Number(r.nsr)), [1, 2]); assert.notEqual(rows[0].hash, rows[1].hash);
  const sheet = await api(f.token, 'GET', '/api/store/me/timesheet');
  assert.equal(sheet.status, 200); assert.ok(sheet.data.days.length >= 28);
  // pedido de ajuste
  const y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const rq = await api(f.token, 'POST', '/api/store/me/clock-requests', { day: y, time: '08:00', reason: 'Esqueci de bater a entrada' });
  assert.equal(rq.status, 201, JSON.stringify(rq.data));
  assert.equal((await api(f.token, 'POST', '/api/store/me/clock-requests', { day: '2099-01-01', time: '08:00', reason: 'futuro' })).status, 400);
  // funcionario nao acessa o DP
  assert.equal((await api(f.token, 'GET', '/api/store/hr/today')).status, 403);
  assert.equal((await api(f.token, 'GET', '/api/store/hr/requests')).status, 403);
  // gerente com hr.manage
  const today = await api(g.token, 'GET', '/api/store/hr/today');
  assert.equal(today.status, 200); assert.equal(today.data.pending_requests, 1);
  const me = today.data.rows.find((r) => r.id === f.id);
  assert.equal(me.status, 'break'); assert.equal(me.marks.length, 2);
  const list = (await api(g.token, 'GET', '/api/store/hr/requests')).data;
  assert.equal((await api(g.token, 'POST', `/api/store/hr/requests/${list[0].id}/approve`, { answer: 'ok' })).status, 200);
  assert.equal((await api(g.token, 'POST', `/api/store/hr/requests/${list[0].id}/approve`, {})).status, 400, 'não aprova duas vezes');
  // ficha, jornada, salario so pelo dono
  let r = await api(g.token, 'PUT', `/api/store/hr/employees/${f.id}`, { job_title: 'Operador de caixa', cpf: '123.456.789-09', admission_date: '2026-01-10', start_time: '08:00', schedule: { 6: 0 }, salary: 9999 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let emps = (await api(g.token, 'GET', '/api/store/hr/employees')).data;
  assert.equal(emps.find((e) => e.id === f.id).salary, undefined, 'gerente não vê salário');
  emps = (await api(s.token, 'GET', '/api/store/hr/employees')).data;
  const fe = emps.find((e) => e.id === f.id);
  assert.equal(fe.salary, null, 'gerente não define salário'); assert.equal(fe.schedule['6'], 0); assert.equal(fe.cpf, '12345678909');
  assert.equal((await api(s.token, 'PUT', `/api/store/hr/employees/${f.id}`, { salary: 2100.5 })).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/store/hr/employees')).data.find((e) => e.id === f.id).salary, 2100.5);
  assert.equal((await api(g.token, 'PUT', `/api/store/hr/employees/${f.id}`, { cpf: '123' })).status, 400);
  // marcacao manual, anular, abono
  r = await api(g.token, 'POST', '/api/store/hr/entries', { user_id: f.id, day: y, time: '17:00', reason: 'Saída não registrada' });
  assert.equal(r.status, 201);
  assert.equal((await api(g.token, 'POST', `/api/store/hr/entries/${r.data.id}/void`, { reason: 'lançada errada' })).status, 200);
  assert.equal((await api(g.token, 'POST', `/api/store/hr/entries/${r.data.id}/void`, { reason: 'de novo' })).status, 404);
  assert.equal((await api(g.token, 'POST', '/api/store/hr/day-notes', { user_id: f.id, day: y, kind: 'abono', note: 'médico' })).status, 201);
  const sh = (await api(g.token, 'GET', `/api/store/hr/timesheet?user_id=${f.id}&month=${y.slice(0, 7)}`)).data;
  const dy = sh.days.find((d) => d.day === y);
  assert.equal(dy.status, 'note'); assert.equal(dy.marks.length, 1); assert.equal(dy.marks[0].source, 'request');
  assert.equal(sh.voided.length, 1);
  const x = await api(g.token, 'GET', `/api/store/hr/timesheet.xlsx?month=${y.slice(0, 7)}`);
  assert.equal(x.status, 200); assert.ok(x.data.length > 1000);
  // ponto desabilitado
  await api(g.token, 'PUT', `/api/store/hr/employees/${f.id}`, { clock_enabled: false });
  assert.equal((await api(f.token, 'POST', '/api/store/me/clock', {})).status, 403);
  await api(g.token, 'PUT', `/api/store/hr/employees/${f.id}`, { clock_enabled: true, require_location: true });
  await db.query("UPDATE time_entries SET at = at - interval '1 hour' WHERE user_id=$1", [f.id]);
  const nl = await api(f.token, 'POST', '/api/store/me/clock', {});
  assert.equal(nl.status, 400); assert.equal(nl.data.details.code, 'LOCATION_REQUIRED');
  // isolamento entre empresas
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'GET', `/api/store/hr/timesheet?user_id=${f.id}`)).status, 404);
  assert.equal((await api(o.token, 'GET', `/api/store/me/clock/${m.data.id}/receipt`)).status, 404);
  assert.equal((await api(o.token, 'POST', `/api/store/hr/entries/${r.data.id}/void`, { reason: 'x invasao' })).status, 404);
  assert.equal((await api(o.token, 'GET', '/api/store/hr/today')).data.rows.length, 0);
});
