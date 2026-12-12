/**
 * API v2 — «готовая версия для тестирования» по MASTER-ТЗ (разделы 5–15, 20–26, 29–30).
 *
 * Все маршруты живут под /api/v2/, старые /api/* продолжают работать.
 * Режим: TELEGRAM_TEST / demo-no-prize-v1. Реальных денег нет.
 */

import { ROLES, POT_KINDS, PRIZE_MODE, CURRENCIES, formatMinor, kopaLevel } from './schema.js';
import { kvGet, kvPut, kvList, audit, rolesOf, rightsOf, readAudit, hasRight, claimIdempotency } from './store.js';
import { geoTree, cityById, tzForRegion, OKRUGS, REGIONS, utcOffsetHours, TZ_SAKHALIN } from './geo.js';
import * as Kopa from './kopa.js';
import * as Fin from './finance.js';
import * as Help from './help.js';
import * as Trans from './transparency.js';
import * as Admin from './admin.js';
import * as Tax from './tax.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-podelis-session',
};

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

async function readBody(request) {
  try {
    const text = await request.text();
    return text ? JSON.parse(text) : {};
  } catch (err) {
    return {};
  }
}

/* ------------------------------------------------------------------ */
/* Демо-данные (seed)                                                   */
/* ------------------------------------------------------------------ */

/**
 * Ленивая инициализация демо-данных: копилки двух видов, программы,
 * бесплатные мероприятия, расписание «Дня добрых дел», активация городов.
 */
export async function ensureSeed(env) {
  const flag = await kvGet(env, 'meta:seed:v2', 'json');
  if (flag && flag.done) return false;

  const pots = [
    {
      id: 'pot-sakhalin-help', kind: 'good', title: 'Копилка добра: помощь соседям',
      description: 'Целевые средства на подтверждённые заявки на помощь в Сахалинской области.',
      city: 'yuzhno-sakhalinsk', city_name: 'Южно-Сахалинск', region_code: 'ru-sak',
      program_id: 'prog-help-sakhalin', goal_minor: 5000000, collected_minor: 1284500,
      contributors: 214, status: 'active', deadline: '2026-12-31', is_demo: true,
    },
    {
      id: 'pot-sakhalin-children', kind: 'good', title: 'Копилка добра: помощь детям',
      description: 'Детские программы: реабилитация, кружки, школьные наборы.',
      city: 'yuzhno-sakhalinsk', city_name: 'Южно-Сахалинск', region_code: 'ru-sak',
      program_id: 'prog-children', goal_minor: 3000000, collected_minor: 640300,
      contributors: 97, status: 'active', deadline: '2026-12-31', is_demo: true,
    },
    {
      id: 'pot-gifts-community', kind: 'gifts', title: 'Копилка подарков: праздники города',
      description: 'Финансирование бесплатных подарков и призов для жителей города.',
      city: 'yuzhno-sakhalinsk', city_name: 'Южно-Сахалинск', region_code: 'ru-sak',
      program_id: 'prog-gifts-city', goal_minor: 1500000, collected_minor: 412000,
      contributors: 61, status: 'active', deadline: '2026-12-31', is_demo: true,
    },
    {
      id: 'pot-gifts-volunteers', kind: 'gifts', title: 'Копилка подарков: волонтёрам',
      description: 'Благодарность волонтёрам и активистам сообщества.',
      city: 'kholmsk', city_name: 'Холмск', region_code: 'ru-sak',
      program_id: 'prog-gifts-volunteers', goal_minor: 800000, collected_minor: 158700,
      contributors: 33, status: 'active', deadline: '2026-12-31', is_demo: true,
    },
  ];
  for (const p of pots) await Fin.upsertPot(env, p);

  const campaigns = [
    {
      id: 'camp-2026-12-sakhalin',
      title: 'Новогодний круг добра',
      city: 'yuzhno-sakhalinsk',
      city_name: 'Южно-Сахалинск',
      description: 'Бесплатное мероприятие для жителей города. Реальных призов нет: режим demo-no-prize-v1.',
      rules_version: Trans.RULES_VERSION,
      prize_mode: PRIZE_MODE,
      status: 'open',
      starts_at: '2026-12-01T00:00:00Z',
      draw_at: '2026-12-20T12:00:00Z',
      free_participation: true,
    },
    {
      id: 'camp-2026-12-community',
      title: 'Клуб добрых соседей',
      city: 'kholmsk',
      city_name: 'Холмск',
      description: 'Бесплатное участие, без билетов и без оплаты шанса.',
      rules_version: Trans.RULES_VERSION,
      prize_mode: PRIZE_MODE,
      status: 'open',
      starts_at: '2026-12-05T00:00:00Z',
      draw_at: '2026-12-22T12:00:00Z',
      free_participation: true,
    },
  ];
  for (const c of campaigns) {
    await kvPut(env, `c:campaign:${c.id}`, { ...c, created_at: new Date().toISOString() });
  }

  const deeds = [
    {
      city: 'yuzhno-sakhalinsk', tz: TZ_SAKHALIN,
      title: 'День добрых дел — Южно-Сахалинск',
      starts_at: '2026-12-20T00:00:00+11:00', ends_at: '2026-12-20T23:59:00+11:00',
      programs: [
        { id: 'prog-help-sakhalin', title: 'Помощь соседям', participants_target: 300 },
        { id: 'prog-children', title: 'Помощь детям', participants_target: 150 },
      ],
    },
    {
      city: 'kholmsk', tz: TZ_SAKHALIN,
      title: 'День добрых дел — Холмск',
      starts_at: '2026-12-21T00:00:00+11:00', ends_at: '2026-12-21T23:59:00+11:00',
      programs: [{ id: 'prog-gifts-volunteers', title: 'Волонтёрам города', participants_target: 80 }],
    },
  ];
  for (const d of deeds) await Help.setDeedSchedule(env, d.city, d, { id: 'system' });

  for (const cityId of ['yuzhno-sakhalinsk', 'kholmsk', 'khomutovo', 'yuzhno-kurilsk', 'okorotovo', 'aleksandrovsk-sakhalinskiy', 'dolinsk', 'korsakov', 'nevelsk', 'smirnykh', 'tomari', 'poronaysk', 'severo-kurilsk']) {
    await Admin.activateCity(env, cityId, true, { id: 'system', roles: ['owner'] }, { name: (cityById(cityId) || {}).name || cityId });
  }

  await kvPut(env, 'meta:seed:v2', { done: true, at: new Date().toISOString() });
  return true;
}

/* ------------------------------------------------------------------ */
/* Профиль и сессия                                                     */
/* ------------------------------------------------------------------ */

async function ensureProfile(env, actor, body = {}) {
  const kk = `u:${actor.id}`;
  let rec = await kvGet(env, kk, 'json');
  if (!rec) {
    const region = body.region_code || 'ru-sak';
    rec = {
      id: actor.id,
      name: actor.name || 'Участник',
      tg_id: actor.tg_id || null,
      guest: !!actor.guest,
      country: 'Россия',
      country_code: 'RU',
      region_code: region,
      region_name: (REGIONS.find((r) => r.code === region) || {}).name || '',
      city: body.city || 'yuzhno-sakhalinsk',
      city_name: (cityById(body.city || 'yuzhno-sakhalinsk') || {}).name || '',
      created_at: new Date().toISOString(),
      stats: { tasks: 0, campaigns: 0, help_given: 0, community_actions: 0, achievements: 0, streak: 0 },
    };
    await kvPut(env, kk, rec);
    await audit(env, 'user_registered', actor, { city: rec.city, region_code: rec.region_code });
    await Kopa.credit(env, actor.id, 'registration', actor, { dedup: 'registration' });
  }
  return rec;
}

async function profileView(env, actor) {
  const rec = await ensureProfile(env, actor);
  const bal = await Kopa.getBalance(env, actor.id);
  const roles = await rolesOf(env, actor.id);
  const stats = rec.stats || {};
  return {
    id: rec.id,
    name: rec.name,
    guest: rec.guest,
    country: rec.country,
    country_code: rec.country_code,
    region_code: rec.region_code,
    region_name: rec.region_name,
    city: rec.city,
    city_name: rec.city_name,
    timezone: tzForRegion(rec.region_code),
    utc_offset: utcOffsetHours(tzForRegion(rec.region_code)),
    roles,
    rights: rightsOf(roles),
    kopa: Kopa.kopaView(bal.balance, { ...stats, lifetime: bal.lifetime }),
    stats,
    created_at: rec.created_at,
  };
}

/* ------------------------------------------------------------------ */
/* Главный экран                                                        */
/* ------------------------------------------------------------------ */

async function homeView(env, actor) {
  const profile = await profileView(env, actor);
  const pots = await Fin.listPots(env);
  const good = pots.filter((p) => p.kind === 'good');
  const gifts = pots.filter((p) => p.kind === 'gifts');
  const bal = await Kopa.getBalance(env, actor.id);
  const deed = await Help.getDeedSchedule(env, profile.city);
  const cd = Help.countdown(deed);

  const campaignNames = await kvList(env, 'c:campaign:');
  const campaigns = [];
  for (const n of campaignNames) {
    const c = await kvGet(env, n, 'json');
    if (c && c.status === 'open') {
      const tickets = await Trans.listTickets(env, c.id);
      const ticket = await Trans.getTicket(env, c.id, actor.id);
      campaigns.push({
        id: c.id, title: c.title, city: c.city, city_name: c.city_name,
        description: c.description, prize_mode: c.prize_mode, free_participation: true,
        draw_at: c.draw_at, participants_count: tickets.length,
        my_ticket_number: ticket ? ticket.ticket_number : null,
      });
    }
  }

  const myHelp = await Help.listHelp(env, { applicantId: actor.id, limit: 5 });
  const funds = await Fin.fundsReport(env);

  return {
    profile,
    funds,
    pots: {
      good: {
        kind: 'good', label: POT_KINDS.good.label, purpose: POT_KINDS.good.purpose,
        collected_minor: good.reduce((s, p) => s + (p.collected_minor || 0), 0),
        goal_minor: good.reduce((s, p) => s + (p.goal_minor || 0), 0),
        contributors: good.reduce((s, p) => s + (p.contributors || 0), 0),
        items: good.map(potView),
      },
      gifts: {
        kind: 'gifts', label: POT_KINDS.gifts.label, purpose: POT_KINDS.gifts.purpose,
        collected_minor: gifts.reduce((s, p) => s + (p.collected_minor || 0), 0),
        goal_minor: gifts.reduce((s, p) => s + (p.goal_minor || 0), 0),
        contributors: gifts.reduce((s, p) => s + (p.contributors || 0), 0),
        items: gifts.map(potView),
      },
      note: 'Копилки финансово независимы: средства одной не переводятся в другую.',
    },
    deed: deed ? { ...deed, countdown: cd } : null,
    campaigns,
    my_help: myHelp.map(helpView),
    kopa: Kopa.kopaView(bal.balance, { ...(profile.stats || {}), lifetime: bal.lifetime }),
    demo: true,
    prize_mode: PRIZE_MODE,
  };
}

function potView(p) {
  const progress = p.goal_minor ? Math.min(100, Math.round((p.collected_minor / p.goal_minor) * 100)) : 0;
  return {
    id: p.id, kind: p.kind, title: p.title, description: p.description,
    city: p.city, city_name: p.city_name, program_id: p.program_id,
    collected_minor: p.collected_minor, goal_minor: p.goal_minor,
    collected_text: formatMinor(p.collected_minor), goal_text: formatMinor(p.goal_minor),
    contributors: p.contributors, progress, status: p.status, deadline: p.deadline,
    is_demo: p.is_demo !== false,
  };
}

function helpView(r) {
  return {
    id: r.id, number: r.number, category: r.category, category_title: r.category_title,
    amount_minor: r.amount_minor, amount_text: formatMinor(r.amount_minor),
    status: r.status, created_at: r.created_at, decided_at: r.decided_at || null,
    total_score: r.total_score ?? null, approved_amount_minor: r.approved_amount_minor ?? null,
    approved_amount_text: r.approved_amount_minor ? formatMinor(r.approved_amount_minor) : null,
    history: r.history || [],
  };
}

/* ------------------------------------------------------------------ */
/* Роутер                                                               */
/* ------------------------------------------------------------------ */

export async function handleV2(request, env, path, url, identity, body0) {
  await ensureSeed(env);
  const body = body0 || (request.method === 'POST' ? await readBody(request) : {});
  const isPost = request.method === 'POST';

  /* --- общедоступное --- */

  if (path === '/api/v2/health') {
    const mode = await Admin.currentMode(env);
    return json({
      ok: true, service: 'podelis-api', version: '2.0.0', demo: env.DEMO_MODE === '1',
      mode, prize_mode: PRIZE_MODE, kv: !!env.PODELIS, now: new Date().toISOString(),
    });
  }

  if (path === '/api/v2/geo') {
    const active = await Admin.listActiveCities(env);
    return json({
      ok: true,
      planet: 'Земля',
      countries: [{ id: 'ru', name: 'Россия', code: 'RU' }],
      okrugs: geoTree(),
      active_cities: active.map((c) => c.city_id),
      cities: REGIONS.flatMap((r) => r.cities.map((c) => ({
        ...c, region_code: r.code, region_name: r.name, okrug: r.okrug,
        timezone: tzForRegion(r.code),
      }))),
    });
  }

  if (path === '/api/v2/funds') {
    return json({ ok: true, report: await Fin.fundsReport(env) });
  }

  if (path === '/api/v2/tax/versions') {
    return json({ ok: true, versions: await Tax.listTaxVersions(env) });
  }

  if (path === '/api/v2/tax/calc' && isPost) {
    const calc = await Tax.calculate(env, body, identity);
    return json({ ok: true, calculation: calc });
  }

  if (path === '/api/v2/roles') {
    return json({ ok: true, roles: Admin.rolesCatalog() });
  }

  if (path === '/api/v2/campaigns') {
    const names = await kvList(env, 'c:campaign:');
    const out = [];
    for (const n of names) {
      const c = await kvGet(env, n, 'json');
      if (!c) continue;
      const tickets = await Trans.listTickets(env, c.id);
      const protocol = await Trans.getProtocol(env, c.id);
      out.push({
        ...c,
        participants_count: tickets.length,
        protocol_published: !!protocol,
        protocol_checksum: protocol ? protocol.checksum : null,
      });
    }
    return json({ ok: true, campaigns: out, prize_mode: PRIZE_MODE });
  }

  if (path.startsWith('/api/v2/campaigns/') && path.endsWith('/protocol')) {
    const id = path.split('/')[4];
    const protocol = await Trans.getProtocol(env, id);
    if (!protocol) return json({ ok: false, error: 'protocol_not_found' }, 404);
    return json({ ok: true, protocol });
  }

  if (path.startsWith('/api/v2/campaigns/') && path.endsWith('/verify')) {
    const id = path.split('/')[4];
    const result = await Trans.verifyProtocol(env, id, crypto.subtle);
    return json(result, result.ok ? 200 : 400);
  }

  if (path.startsWith('/api/v2/campaigns/') && path.endsWith('/my-number')) {
    const id = path.split('/')[4];
    if (!identity.id) return json({ ok: false, error: 'no_identity' }, 400);
    const result = await Trans.checkMyNumber(env, id, identity.id);
    return json(result, result.ok ? 200 : 400);
  }

  /* --- требует идентификации --- */

  if (!identity.id) {
    return json({ ok: false, error: 'no_identity', reason: identity.reason || 'anonymous' }, 400);
  }
  const actor = { id: identity.id, name: identity.name, tg_id: identity.tg_id, roles: await rolesOf(env, identity.id) };

  if (path === '/api/v2/session' && isPost) {
    const rec = await ensureProfile(env, actor, body);
    if (body.region_code || body.city) {
      const updated = { ...rec };
      if (body.region_code) {
        updated.region_code = body.region_code;
        updated.region_name = (REGIONS.find((r) => r.code === body.region_code) || {}).name || '';
      }
      if (body.city) {
        const c = cityById(body.city);
        updated.city = body.city;
        updated.city_name = c ? c.name : body.city;
        if (c) {
          updated.region_code = c.region_code;
          updated.region_name = c.region_name;
        }
      }
      updated.timezone = tzForRegion(updated.region_code);
      await kvPut(env, `u:${actor.id}`, updated);
      await audit(env, 'profile_updated', actor, { city: updated.city, region_code: updated.region_code });
    }
    // Ежедневная активность — один раз в сутки.
    const daily = await Kopa.credit(env, actor.id, 'daily_activity', actor, { dedup: 'daily' });
    return json({
      ok: true,
      profile: await profileView(env, actor),
      kopa_credited: daily.ok ? daily.amount : 0,
      kopa_note: daily.ok ? null : daily.error,
    });
  }

  if (path === '/api/v2/profile') {
    return json({ ok: true, profile: await profileView(env, actor) });
  }

  if (path === '/api/v2/profile/update' && isPost) {
    const rec = await ensureProfile(env, actor);
    const updated = { ...rec };
    if (body.name) updated.name = String(body.name).slice(0, 64);
    if (body.region_code) {
      updated.region_code = body.region_code;
      updated.region_name = (REGIONS.find((r) => r.code === body.region_code) || {}).name || '';
    }
    if (body.city) {
      const c = cityById(body.city);
      updated.city = body.city;
      updated.city_name = c ? c.name : body.city;
      if (c) { updated.region_code = c.region_code; updated.region_name = c.region_name; }
    }
    updated.timezone = tzForRegion(updated.region_code);
    await kvPut(env, `u:${actor.id}`, updated);
    await audit(env, 'profile_updated', actor, { city: updated.city });
    return json({ ok: true, profile: await profileView(env, actor) });
  }

  if (path === '/api/v2/home') {
    return json({ ok: true, ...(await homeView(env, actor)) });
  }

  if (path === '/api/v2/kopa') {
    const bal = await Kopa.getBalance(env, actor.id);
    const profile = await profileView(env, actor);
    return json({
      ok: true,
      kopa: Kopa.kopaView(bal.balance, { ...(profile.stats || {}), lifetime: bal.lifetime }),
      ledger: await Kopa.getLedger(env, actor.id),
      rules: Object.values(Kopa.KOPA_RULES).map((r) => ({ id: r.id, title: r.title, amount: r.amount, daily: r.daily, limit: r.limit })),
    });
  }

  if (path === '/api/v2/kopa/action' && isPost) {
    // Демонстрационное действие. Сумму определяет сервер по правилу.
    const rule = String(body.action || '');
    const res = await Kopa.credit(env, actor.id, rule, actor, { dedup: body.dedup, source: body.source, ref: body.ref });
    if (!res.ok) return json({ ok: false, error: res.error, ...res }, 400);
    const profile = await profileView(env, actor);
    return json({ ok: true, amount: res.amount, kopa: Kopa.kopaView(res.balance, { ...(profile.stats || {}), lifetime: res.balance }) });
  }

  if (path === '/api/v2/pots') {
    const kind = url.searchParams.get('kind');
    const pots = await Fin.listPots(env, kind ? { kind } : {});
    return json({ ok: true, pots: pots.map(potView), kinds: POT_KINDS });
  }

  if (path === '/api/v2/pots/balances') {
    const b = await Fin.potBalances(env);
    return json({
      ok: true,
      balances: {
        good: { ...b.good, collected_text: formatMinor(b.good.collected_minor), goal_text: formatMinor(b.good.goal_minor) },
        gifts: { ...b.gifts, collected_text: formatMinor(b.gifts.collected_minor), goal_text: formatMinor(b.gifts.goal_minor) },
      },
      note: 'Копилки независимы. Балансы не смешиваются и не переводятся друг в друга.',
    });
  }

  if (path === '/api/v2/pots/contribute' && isPost) {
    // Демо-вклад: реальных платежей нет. Разрешённые суммы раздела 11.
    const pot = await Fin.getPot(env, String(body.potId || ''));
    if (!pot) return json({ ok: false, error: 'unknown_pot' }, 404);
    if (pot.status !== 'active') return json({ ok: false, error: 'pot_closed' }, 400);
    const allowed = [100, 500, 1000, 5000, 10000];
    const major = Number(body.amount);
    if (!allowed.includes(major)) {
      return json({ ok: false, error: 'bad_amount', allowed, note: 'Доступные суммы в демо: 1, 5, 10, 50, 100 ₽.' }, 400);
    }
    const res = await Fin.createOperation(env, {
      type: 'demo_donation',
      amount_minor: major * 100,
      currency: 'RUB',
      source: 'demo',
      recipient: pot.title,
      purpose: `Демо-вклад в копилку «${pot.title}»`,
      pot_id: pot.id,
      city: pot.city,
      territory: pot.city_name || 'Россия',
      organization: 'ООО «Поделись рублём» (демо)',
      document: { kind: 'demo_receipt', number: `DEMO-${Date.now()}` },
      is_demo: true,
      idempotency_key: body.idempotency_key || `contrib:${actor.id}:${pot.id}:${Date.now()}`,
    }, actor);
    // KOPA начисляется только за бесплатное действие — «помощь сообществу».
    const kopa = await Kopa.credit(env, actor.id, 'community_help', actor, { dedup: `contrib:${pot.id}:${Date.now()}` });
    await audit(env, 'pot_contributed', actor, { pot_id: pot.id, amount_minor: major * 100, demo: true });
    return json({
      ok: true, demo: true, operation: res.operation, duplicate: res.duplicate,
      pot: potView(await Fin.getPot(env, pot.id)),
      kopa_credited: kopa.ok ? kopa.amount : 0,
      note: 'Демо-операция. Реальных платежей не проводилось, средства не списаны.',
    });
  }

  if (path === '/api/v2/operations') {
    const ops = await Fin.listOperations(env, { limit: 100 });
    return json({
      ok: true,
      operations: ops.map((o) => ({ ...o, amount_text: formatMinor(o.amount_minor), currency: o.currency })),
    });
  }

  if (path === '/api/v2/help/apply' && isPost) {
    try {
      const res = await Help.applyHelp(env, body, actor);
      if (!res.ok) return json({ ok: false, error: res.error }, 400);
      return json({ ok: true, request: helpView(res.request) });
    } catch (err) {
      return json({ ok: false, error: String(err.message || err) }, 400);
    }
  }

  if (path === '/api/v2/help/mine') {
    const list = await Help.listHelp(env, { applicantId: actor.id });
    return json({ ok: true, requests: list.map(helpView), criteria: Help.HELP_CRITERIA, categories: Help.HELP_CATEGORIES });
  }

  if (path === '/api/v2/help/criteria') {
    return json({ ok: true, criteria: Help.HELP_CRITERIA, categories: Help.HELP_CATEGORIES });
  }

  if (path === '/api/v2/deeds') {
    const city = url.searchParams.get('city') || (await profileView(env, actor)).city;
    const schedule = await Help.getDeedSchedule(env, city);
    return json({
      ok: true,
      schedule: schedule ? { ...schedule, countdown: Help.countdown(schedule) } : null,
      timezone: tzForRegion((await profileView(env, actor)).region_code),
    });
  }

  if (path.startsWith('/api/v2/campaigns/') && path.endsWith('/join') && isPost) {
    const id = path.split('/')[4];
    const c = await kvGet(env, `c:campaign:${id}`, 'json');
    if (!c) return json({ ok: false, error: 'unknown_campaign' }, 404);
    if (c.status !== 'open') return json({ ok: false, error: 'campaign_closed' }, 400);
    const res = await Trans.joinCampaign(env, id, actor.id, actor);
    await Kopa.credit(env, actor.id, 'campaign_join', actor, { dedup: id, ref: id });
    const rec = await kvGet(env, `u:${actor.id}`, 'json');
    if (rec) {
      rec.stats = rec.stats || {};
      rec.stats.campaigns = (rec.stats.campaigns || 0) + 1;
      await kvPut(env, `u:${actor.id}`, rec);
    }
    return json({
      ok: true,
      already: res.already,
      ticket: res.ticket,
      note: 'Участие бесплатное. Шанс не покупается и не продаётся. В режиме demo-no-prize-v1 реальных призов нет.',
    });
  }

  if (path.startsWith('/api/v2/campaigns/') && path.endsWith('/draw') && isPost) {
    const id = path.split('/')[4];
    if (!hasRight(actor.roles, 'campaign.manage') && env.DEMO_MODE !== '1') {
      return json({ ok: false, error: 'forbidden' }, 403);
    }
    const c = await kvGet(env, `c:campaign:${id}`, 'json');
    if (!c) return json({ ok: false, error: 'unknown_campaign' }, 404);
    const existing = await Trans.getProtocol(env, id);
    if (existing) return json({ ok: true, already: true, protocol: existing, note: 'Результат уже опубликован и не может быть переигран.' });

    const tickets = await Trans.listTickets(env, id);
    if (!tickets.length) return json({ ok: false, error: 'no_participants' }, 400);

    const drand = await Trans.drandRandomness();
    let randomness = drand.randomness;
    let source = 'drand';
    let status = 'published';
    let fallbackNote = null;
    if (!drand.ok) {
      const fb = await Trans.fallbackRandomness(env, id, crypto.subtle);
      randomness = fb.randomness;
      source = 'fallback';
      status = 'pending';
      fallbackNote = `drand недоступен (${drand.error}). Статус результата — ожидание. ${fb.note}`;
    }
    const winner = await Trans.pickWinner(randomness, tickets, crypto.subtle);
    const published = await Trans.publishProtocol(env, id, {
      campaignId: id,
      campaignTitle: c.title,
      rulesVersion: c.rules_version || Trans.RULES_VERSION,
      prizeMode: PRIZE_MODE,
      tickets,
      randomness,
      randomnessSource: source,
      winner,
      drawnAt: new Date().toISOString(),
      status,
      meta: { ...c, protocol_status: status },
      subtle: crypto.subtle,
    }, actor);
    return json({
      ok: true,
      protocol: published.protocol,
      status,
      fallback_note: fallbackNote,
      note: status === 'pending'
        ? 'Результат рассчитан по документированному fallback-алгоритму: drand был недоступен. Статус — ожидание.'
        : 'Результат рассчитан по публичной случайности drand.',
    });
  }

  /* --- админ --- */

  if (path === '/api/v2/admin/overview') {
    if (!hasRight(actor.roles, 'audit.view') && !hasRight(actor.roles, 'report.view')) {
      return json({ ok: false, error: 'forbidden' }, 403);
    }
    return json({ ok: true, ...(await Admin.adminOverview(env)) });
  }

  if (path === '/api/v2/admin/audit') {
    if (!hasRight(actor.roles, 'audit.view')) return json({ ok: false, error: 'forbidden' }, 403);
    return json({ ok: true, audit: await readAudit(env, 200) });
  }

  if (path === '/api/v2/admin/cities' && isPost) {
    try {
      const rec = await Admin.activateCity(env, String(body.city_id || ''), !!body.active, actor, { name: body.name || null });
      return json({ ok: true, city: rec });
    } catch (err) {
      return json({ ok: false, error: String(err.message || err) }, 403);
    }
  }

  if (path === '/api/v2/admin/roles' && isPost) {
    try {
      const rec = await Admin.setRoles(env, String(body.user_id || ''), Array.isArray(body.roles) ? body.roles : [], actor);
      return json({ ok: true, roles: rec.roles });
    } catch (err) {
      return json({ ok: false, error: String(err.message || err) }, 403);
    }
  }

  if (path === '/api/v2/admin/mode' && isPost) {
    try {
      const mode = await Admin.setMode(env, String(body.mode || ''), actor, body.confirm_financial === true);
      return json({ ok: true, mode });
    } catch (err) {
      return json({ ok: false, error: String(err.message || err) }, 403);
    }
  }

  if (path === '/api/v2/admin/decisions' && isPost) {
    if (!hasRight(actor.roles, 'help.decide')) return json({ ok: false, error: 'forbidden' }, 403);
    try {
      const updated = await Help.decideHelp(env, String(body.id || ''), body, actor);
      return json({ ok: true, request: helpView(updated) });
    } catch (err) {
      return json({ ok: false, error: String(err.message || err) }, 400);
    }
  }

  if (path === '/api/v2/admin/requests') {
    if (!hasRight(actor.roles, 'help.decide') && !hasRight(actor.roles, 'help.prepare')) {
      return json({ ok: false, error: 'forbidden' }, 403);
    }
    const list = await Help.listHelp(env, { limit: 100 });
    return json({ ok: true, requests: list.map(helpView), criteria: Help.HELP_CRITERIA });
  }

  return json({ ok: false, error: 'not_found', path }, 404);
}
