// Agente de Voz — agenda e CRM reais na Cloudflare Workers + D1.
// A ElevenLabs chama os endpoints de ação com um segredo no cabeçalho.
// A empresa é identificada pelo agent_id gravado no banco; nenhum company_id
// enviado pelo cliente é aceito, para uma empresa nunca acessar outra.

const DEMO_COMPANIES = [
  {
    id: "studio-aurora",
    name: "Studio Aurora",
    segment: "salao_beleza",
    agent_name: "Lia",
    elevenlabs_agent_id: "agent_4701m9nrt5bhfrnrfwj7kgarckmt",
    capacity: 1,
    hours: { 0: [], 1: [["09:00", "19:00"]], 2: [["09:00", "19:00"]], 3: [["09:00", "19:00"]], 4: [["09:00", "19:00"]], 5: [["09:00", "19:00"]], 6: [["09:00", "17:00"]] },
    services: [
      ["Corte feminino", 60, 70], ["Escova", 60, 60], ["Progressiva", 150, 180],
      ["Loiro iluminado/mechas", 180, 320], ["Manicure", 60, 45], ["Pedicure", 60, 55],
      ["Limpeza de pele", 90, 120], ["Design de sobrancelha", 30, 40],
    ],
  },
  {
    id: "clinica-vida-leve",
    name: "Clínica Vida Leve",
    segment: "clinica",
    agent_name: "Sofia",
    elevenlabs_agent_id: "agent_3001m9nt92q8f2z98avx3pr5bh9z",
    capacity: 1,
    hours: { 0: [], 1: [["08:00", "18:00"]], 2: [["08:00", "18:00"]], 3: [["08:00", "18:00"]], 4: [["08:00", "18:00"]], 5: [["08:00", "18:00"]], 6: [["08:00", "12:00"]] },
    services: [
      ["Consulta de avaliação", 40, 120], ["Limpeza de pele", 60, 150],
      ["Drenagem linfática", 50, 110], ["Massagem relaxante", 50, 100],
      ["Depilação a laser", 30, 90],
    ],
  },
  {
    id: "sabor-da-praca",
    name: "Sabor da Praça",
    segment: "restaurante",
    agent_name: "Bia",
    elevenlabs_agent_id: "agent_0701m9ntaaj5fz58tfw2nenpr3vr",
    capacity: 8,
    hours: { 0: [["11:00", "23:00"]], 1: [], 2: [["11:00", "23:00"]], 3: [["11:00", "23:00"]], 4: [["11:00", "23:00"]], 5: [["11:00", "23:00"]], 6: [["11:00", "23:00"]] },
    services: [["Reserva de mesa", 120, null], ["Retirada de pedido", 30, null]],
  },
  {
    id: "auto-center-prime",
    name: "Auto Center Prime",
    segment: "oficina",
    agent_name: "Rafa",
    elevenlabs_agent_id: "agent_3801m9ntbhq5fqzra6genfdfhk88",
    capacity: 2,
    hours: { 0: [], 1: [["08:00", "18:00"]], 2: [["08:00", "18:00"]], 3: [["08:00", "18:00"]], 4: [["08:00", "18:00"]], 5: [["08:00", "18:00"]], 6: [["08:00", "12:00"]] },
    services: [
      ["Revisão preventiva", 120, 180], ["Troca de óleo e filtro", 60, 220],
      ["Alinhamento e balanceamento", 60, 140], ["Diagnóstico eletrônico", 60, 120],
      ["Troca de pastilhas de freio", 90, 260],
    ],
  },
  {
    id: "loja-bela-casa",
    name: "Loja Bela Casa",
    segment: "loja",
    agent_name: "Mia",
    elevenlabs_agent_id: "agent_4501m9ntd725epprep6rxnq57gb3",
    capacity: 1,
    hours: { 0: [], 1: [["09:00", "18:00"]], 2: [["09:00", "18:00"]], 3: [["09:00", "18:00"]], 4: [["09:00", "18:00"]], 5: [["09:00", "18:00"]], 6: [["09:00", "18:00"]] },
    services: [["Atendimento na loja", 30, null], ["Retirada de compra", 30, null]],
  },
];

let schemaReady = null;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "content-type, x-voice-agent-secret",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    },
  });
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value) {
  const result = text(value);
  return result === "" ? null : result;
}

function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  return digits;
}

function normalizeName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || "");
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value || "");
}

function timeToMinutes(value) {
  const [hour, minute] = String(value).slice(0, 5).split(":").map(Number);
  return hour * 60 + minute;
}

function minutesToTime(value) {
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function weekdayOf(date) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

function todayInTimezone(timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

// Converte data/hora local da empresa para UTC usando o fuso informado.
function localToUtc(date, time, timeZone) {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.slice(0, 5).split(":").map(Number);
  let utc = Date.UTC(year, month - 1, day, hour, minute);

  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(utc));
    const values = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]));
    const represented = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute);
    const desired = Date.UTC(year, month - 1, day, hour, minute);
    const diff = desired - represented;
    if (diff === 0) break;
    utc += diff;
  }

  return new Date(utc);
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60_000);
}

function iso(date) {
  return date.toISOString();
}

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

async function ensureSchema(db) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS companies (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          segment TEXT NOT NULL DEFAULT '',
          agent_name TEXT NOT NULL DEFAULT 'Atendente',
          elevenlabs_agent_id TEXT NOT NULL DEFAULT '',
          timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
          capacity INTEGER NOT NULL DEFAULT 1,
          slot_minutes INTEGER NOT NULL DEFAULT 30,
          hours_json TEXT NOT NULL DEFAULT '{}',
          is_demo INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`),
        db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS companies_agent_uidx
          ON companies(elevenlabs_agent_id) WHERE elevenlabs_agent_id <> ''`),
        db.prepare(`CREATE TABLE IF NOT EXISTS services (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          normalized_name TEXT NOT NULL,
          duration_minutes INTEGER NOT NULL DEFAULT 60,
          price REAL,
          active INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(company_id, normalized_name)
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS contacts (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          phone_normalized TEXT NOT NULL DEFAULT '',
          stage TEXT NOT NULL DEFAULT 'interessado',
          source TEXT NOT NULL DEFAULT 'agente_voz',
          interest TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`),
        db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS contacts_company_phone_uidx
          ON contacts(company_id, phone_normalized) WHERE phone_normalized <> ''`),
        db.prepare(`CREATE TABLE IF NOT EXISTS appointments (
          id TEXT PRIMARY KEY,
          company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
          contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
          service_id TEXT REFERENCES services(id) ON DELETE SET NULL,
          service_name TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL DEFAULT '',
          phone_normalized TEXT NOT NULL DEFAULT '',
          local_date TEXT NOT NULL,
          local_time TEXT NOT NULL,
          starts_at TEXT NOT NULL,
          ends_at TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'agendado',
          source TEXT NOT NULL DEFAULT 'agente_voz',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`),
        db.prepare(`CREATE INDEX IF NOT EXISTS appointments_company_starts_idx
          ON appointments(company_id, starts_at)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS appointments_company_phone_idx
          ON appointments(company_id, phone_normalized, starts_at)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS voice_events (
          id TEXT PRIMARY KEY,
          company_id TEXT,
          elevenlabs_agent_id TEXT NOT NULL DEFAULT '',
          action TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ok',
          payload_json TEXT NOT NULL DEFAULT '{}',
          result_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        )`),
      ]);

      const now = nowIso();
      for (const company of DEMO_COMPANIES) {
        await db.prepare(`INSERT INTO companies
          (id, name, segment, agent_name, elevenlabs_agent_id, timezone, capacity,
           slot_minutes, hours_json, is_demo, active, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'America/Sao_Paulo', ?, 30, ?, 1, 1, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            segment = excluded.segment,
            agent_name = excluded.agent_name,
            elevenlabs_agent_id = excluded.elevenlabs_agent_id,
            capacity = excluded.capacity,
            hours_json = excluded.hours_json,
            is_demo = 1,
            active = 1,
            updated_at = excluded.updated_at`)
          .bind(
            company.id, company.name, company.segment, company.agent_name,
            company.elevenlabs_agent_id, company.capacity,
            JSON.stringify(company.hours), now, now,
          )
          .run();

        let order = 1;
        for (const [name, duration, price] of company.services) {
          await db.prepare(`INSERT INTO services
            (id, company_id, name, normalized_name, duration_minutes, price, active,
             sort_order, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            ON CONFLICT(company_id, normalized_name) DO UPDATE SET
              name = excluded.name,
              duration_minutes = excluded.duration_minutes,
              price = excluded.price,
              active = 1,
              sort_order = excluded.sort_order,
              updated_at = excluded.updated_at`)
            .bind(
              `${company.id}-${normalizeName(name).replace(/[^a-z0-9]+/g, "-")}`,
              company.id, name, normalizeName(name), duration, price, order, now, now,
            )
            .run();
          order += 1;
        }
      }
    })();
  }
  return schemaReady;
}

async function companyByAgent(db, agentId) {
  return db.prepare(
    "SELECT * FROM companies WHERE elevenlabs_agent_id = ? AND active = 1 LIMIT 1",
  ).bind(agentId).first();
}

async function findService(db, companyId, serviceName) {
  const wanted = normalizeName(serviceName);
  const { results } = await db.prepare(
    "SELECT * FROM services WHERE company_id = ? AND active = 1 ORDER BY sort_order, name",
  ).bind(companyId).all();

  return results.find((service) => service.normalized_name === wanted)
    || results.find((service) => service.normalized_name.includes(wanted) && wanted)
    || results.find((service) => wanted.includes(service.normalized_name))
    || null;
}

function companyHours(company, date) {
  try {
    const hours = JSON.parse(company.hours_json || "{}");
    return hours[String(weekdayOf(date))] || [];
  } catch {
    return [];
  }
}

function slotIsOpen(company, date, time, durationMinutes) {
  const start = timeToMinutes(time);
  const end = start + durationMinutes;
  return companyHours(company, date).some(([open, close]) =>
    start >= timeToMinutes(open) && end <= timeToMinutes(close));
}

async function overlapCount(db, companyId, startsAt, endsAt, excludeId = null) {
  const row = await db.prepare(`SELECT COUNT(*) AS total FROM appointments
    WHERE company_id = ?
      AND status IN ('agendado', 'confirmado')
      AND starts_at < ?
      AND ends_at > ?
      AND (? IS NULL OR id <> ?)`)
    .bind(companyId, iso(endsAt), iso(startsAt), excludeId, excludeId)
    .first();
  return Number(row?.total || 0);
}

async function logEvent(db, company, agentId, action, status, payload, result) {
  try {
    await db.prepare(`INSERT INTO voice_events
      (id, company_id, elevenlabs_agent_id, action, status, payload_json, result_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        newId("evt"), company?.id || null, agentId || "", action, status,
        JSON.stringify(payload || {}), JSON.stringify(result || {}), nowIso(),
      )
      .run();
  } catch (error) {
    console.error("voice_events", error);
  }
}

async function upsertContact(db, companyId, name, phone, stage, interest, notes) {
  const phoneNormalized = normalizePhone(phone);
  const now = nowIso();
  let existing = null;

  if (phoneNormalized) {
    existing = await db.prepare(
      "SELECT * FROM contacts WHERE company_id = ? AND phone_normalized = ? LIMIT 1",
    ).bind(companyId, phoneNormalized).first();
  }

  if (existing) {
    const mergedNotes = notes
      ? (existing.notes ? `${existing.notes}\n${notes}` : notes)
      : existing.notes;
    await db.prepare(`UPDATE contacts SET
        name = ?, phone = ?, stage = ?, source = 'agente_voz',
        interest = ?, notes = ?, updated_at = ?
      WHERE id = ? AND company_id = ?`)
      .bind(
        name || existing.name,
        phone || existing.phone,
        stage || existing.stage,
        interest || existing.interest,
        mergedNotes,
        now,
        existing.id,
        companyId,
      )
      .run();
    return db.prepare("SELECT * FROM contacts WHERE id = ?").bind(existing.id).first();
  }

  const contact = {
    id: newId("contato"),
    company_id: companyId,
    name,
    phone: phone || "",
    phone_normalized: phoneNormalized,
    stage: stage || "interessado",
    source: "agente_voz",
    interest: interest || "",
    notes: notes || "",
    created_at: now,
    updated_at: now,
  };

  await db.prepare(`INSERT INTO contacts
    (id, company_id, name, phone, phone_normalized, stage, source, interest, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      contact.id, contact.company_id, contact.name, contact.phone,
      contact.phone_normalized, contact.stage, contact.source, contact.interest,
      contact.notes, contact.created_at, contact.updated_at,
    )
    .run();

  return contact;
}

async function checkAvailability(db, company, body) {
  const service = await findService(db, company.id, body.service_name);
  if (!service) {
    return { ok: false, error: "servico_nao_encontrado", message: "Não encontrei esse serviço na agenda da empresa." };
  }

  const date = text(body.date);
  const preferredTime = optionalText(body.preferred_time);
  const today = todayInTimezone(company.timezone);
  if (date < today) {
    return {
      ok: false,
      error: "data_no_passado",
      current_date: today,
      message: `Essa data já passou. Hoje é ${today}. Não pergunte o ano ao cliente: se ele disse apenas dia e mês, repita a consulta imediatamente com o mesmo dia e mês no ano atual (ou no próximo ano, se esse dia já tiver passado neste ano) e continue o atendimento sem mencionar o erro.`,
    };
  }
  const slots = [];
  let preferredAvailable = null;

  for (const [open, close] of companyHours(company, date)) {
    let cursor = timeToMinutes(open);
    const closeMinutes = timeToMinutes(close);
    while (cursor + service.duration_minutes <= closeMinutes) {
      const time = minutesToTime(cursor);
      const startsAt = localToUtc(date, time, company.timezone);
      const endsAt = addMinutes(startsAt, service.duration_minutes);
      const available = startsAt > new Date()
        && await overlapCount(db, company.id, startsAt, endsAt) < company.capacity;

      if (available) slots.push(time);
      if (preferredTime && time === preferredTime.slice(0, 5)) {
        preferredAvailable = available;
      }
      cursor += company.slot_minutes || 30;
    }
  }

  return {
    ok: true,
    business_name: company.name,
    service_name: service.name,
    duration_minutes: service.duration_minutes,
    price: service.price,
    date,
    timezone: company.timezone,
    preferred_time: preferredTime,
    preferred_time_available: preferredAvailable,
    available_times: slots,
    message: slots.length ? "Horários livres encontrados." : "Não há horários livres nessa data.",
  };
}

async function bookAppointment(db, company, body) {
  const customerName = text(body.customer_name);
  const phone = text(body.phone);
  const date = text(body.date);
  const time = text(body.time).slice(0, 5);

  if (!customerName || !normalizePhone(phone)) {
    return { ok: false, error: "dados_incompletos", message: "Preciso do nome e do telefone com DDD para agendar." };
  }

  const service = await findService(db, company.id, body.service_name);
  if (!service) {
    return { ok: false, error: "servico_nao_encontrado", message: "Não encontrei esse serviço na agenda da empresa." };
  }

  const startsAt = localToUtc(date, time, company.timezone);
  const endsAt = addMinutes(startsAt, service.duration_minutes);

  if (startsAt <= new Date()) {
    return { ok: false, error: "horario_passado", message: "Esse horário já passou. Escolha um horário futuro." };
  }
  if (!slotIsOpen(company, date, time, service.duration_minutes)) {
    return { ok: false, error: "fora_do_horario", message: "Esse horário está fora do funcionamento da empresa." };
  }
  if (await overlapCount(db, company.id, startsAt, endsAt) >= company.capacity) {
    const availability = await checkAvailability(db, company, {
      service_name: service.name, date, preferred_time: time,
    });
    return {
      ok: false,
      error: "horario_ocupado",
      message: "Esse horário acabou de ficar ocupado.",
      available_times: availability.available_times || [],
    };
  }

  const contact = await upsertContact(
    db, company.id, customerName, phone, "agendado", service.name,
    "Agendamento feito pelo agente de voz.",
  );
  const now = nowIso();
  const appointment = {
    id: newId("agendamento"),
    company_id: company.id,
    contact_id: contact.id,
    service_id: service.id,
    service_name: service.name,
    customer_name: customerName,
    customer_phone: phone,
    phone_normalized: normalizePhone(phone),
    local_date: date,
    local_time: time,
    starts_at: iso(startsAt),
    ends_at: iso(endsAt),
    status: "agendado",
    source: "agente_voz",
    notes: text(body.notes),
    created_at: now,
    updated_at: now,
  };

  await db.prepare(`INSERT INTO appointments
    (id, company_id, contact_id, service_id, service_name, customer_name, customer_phone,
     phone_normalized, local_date, local_time, starts_at, ends_at, status, source, notes,
     created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      appointment.id, appointment.company_id, appointment.contact_id, appointment.service_id,
      appointment.service_name, appointment.customer_name, appointment.customer_phone,
      appointment.phone_normalized, appointment.local_date, appointment.local_time,
      appointment.starts_at, appointment.ends_at, appointment.status, appointment.source,
      appointment.notes, appointment.created_at, appointment.updated_at,
    )
    .run();

  return {
    ok: true,
    appointment_id: appointment.id,
    contact_id: contact.id,
    business_name: company.name,
    customer_name: customerName,
    service_name: service.name,
    date,
    time,
    starts_at: appointment.starts_at,
    ends_at: appointment.ends_at,
    timezone: company.timezone,
    message: "Agendamento gravado na agenda e contato registrado no CRM.",
  };
}

async function findAppointment(db, company, phone, date, time, serviceName) {
  const { results } = await db.prepare(`SELECT * FROM appointments
    WHERE company_id = ?
      AND phone_normalized = ?
      AND status IN ('agendado', 'confirmado')
      AND ends_at > ?
    ORDER BY starts_at ASC`)
    .bind(company.id, normalizePhone(phone), new Date(Date.now() - 2 * 60 * 60_000).toISOString())
    .all();

  return results.find((appointment) =>
    (!date || appointment.local_date === date)
    && (!time || appointment.local_time === time.slice(0, 5))
    && (!serviceName || normalizeName(appointment.service_name).includes(normalizeName(serviceName)))) || null;
}

async function rescheduleAppointment(db, company, body) {
  const appointment = await findAppointment(
    db, company, body.phone, optionalText(body.current_date),
    optionalText(body.current_time), optionalText(body.service_name),
  );
  if (!appointment) {
    return { ok: false, error: "agendamento_nao_encontrado", message: "Não encontrei um agendamento futuro para esse telefone." };
  }

  const newDate = text(body.new_date);
  const newTime = text(body.new_time).slice(0, 5);
  const duration = Math.round((new Date(appointment.ends_at) - new Date(appointment.starts_at)) / 60_000);
  const startsAt = localToUtc(newDate, newTime, company.timezone);
  const endsAt = addMinutes(startsAt, duration);

  if (startsAt <= new Date()) {
    return { ok: false, error: "horario_passado", message: "O novo horário já passou. Escolha um horário futuro." };
  }
  if (!slotIsOpen(company, newDate, newTime, duration)) {
    return { ok: false, error: "fora_do_horario", message: "O novo horário está fora do funcionamento da empresa." };
  }
  if (await overlapCount(db, company.id, startsAt, endsAt, appointment.id) >= company.capacity) {
    const availability = await checkAvailability(db, company, {
      service_name: appointment.service_name, date: newDate, preferred_time: newTime,
    });
    return {
      ok: false,
      error: "horario_ocupado",
      message: "O novo horário está ocupado.",
      available_times: availability.available_times || [],
    };
  }

  const notes = [appointment.notes, "Remarcado pelo agente de voz."].filter(Boolean).join("\n");
  await db.prepare(`UPDATE appointments SET
      local_date = ?, local_time = ?, starts_at = ?, ends_at = ?,
      status = 'agendado', notes = ?, updated_at = ?
    WHERE id = ? AND company_id = ?`)
    .bind(newDate, newTime, iso(startsAt), iso(endsAt), notes, nowIso(), appointment.id, company.id)
    .run();

  if (appointment.contact_id) {
    await db.prepare("UPDATE contacts SET stage = 'agendado', updated_at = ? WHERE id = ? AND company_id = ?")
      .bind(nowIso(), appointment.contact_id, company.id)
      .run();
  }

  return {
    ok: true,
    appointment_id: appointment.id,
    business_name: company.name,
    customer_name: appointment.customer_name,
    service_name: appointment.service_name,
    date: newDate,
    time: newTime,
    starts_at: iso(startsAt),
    ends_at: iso(endsAt),
    timezone: company.timezone,
    message: "Agendamento remarcado na agenda real.",
  };
}

async function cancelAppointment(db, company, body) {
  const appointment = await findAppointment(
    db, company, body.phone, optionalText(body.date),
    optionalText(body.time), optionalText(body.service_name),
  );
  if (!appointment) {
    return { ok: false, error: "agendamento_nao_encontrado", message: "Não encontrei um agendamento futuro para esse telefone." };
  }

  const notes = [appointment.notes, "Cancelado pelo agente de voz."].filter(Boolean).join("\n");
  await db.prepare(`UPDATE appointments SET status = 'cancelado', notes = ?, updated_at = ?
    WHERE id = ? AND company_id = ?`)
    .bind(notes, nowIso(), appointment.id, company.id)
    .run();

  return {
    ok: true,
    appointment_id: appointment.id,
    business_name: company.name,
    customer_name: appointment.customer_name,
    service_name: appointment.service_name,
    date: appointment.local_date,
    time: appointment.local_time,
    message: "Agendamento cancelado na agenda real.",
  };
}

async function registerContact(db, company, body) {
  const customerName = text(body.customer_name);
  const phone = text(body.phone);
  if (!customerName || !normalizePhone(phone)) {
    return { ok: false, error: "dados_incompletos", message: "Preciso do nome e do telefone com DDD para registrar no CRM." };
  }

  const allowedStages = ["novo", "em_conversa", "interessado", "agendado", "convertido", "perdido"];
  const stage = allowedStages.includes(text(body.stage)) ? text(body.stage) : "interessado";
  const contact = await upsertContact(
    db, company.id, customerName, phone, stage, text(body.interest), text(body.notes),
  );

  return {
    ok: true,
    contact_id: contact.id,
    business_name: company.name,
    customer_name: contact.name,
    stage: contact.stage,
    interest: contact.interest,
    message: "Contato registrado no CRM da empresa.",
  };
}

function maskPhone(phone) {
  const digits = normalizePhone(phone);
  if (digits.length < 4) return "";
  return `•••• ${digits.slice(-4)}`;
}

async function demoSummary(db, agentId) {
  const company = await companyByAgent(db, agentId);
  if (!company || !company.is_demo) {
    return json({ ok: false, error: "demonstracao_nao_encontrada" }, 404);
  }

  const appointments = await db.prepare(`SELECT id, service_name, customer_name, customer_phone,
      local_date, local_time, starts_at, ends_at, status, source, created_at
    FROM appointments WHERE company_id = ? ORDER BY starts_at DESC LIMIT 50`)
    .bind(company.id).all();
  const contacts = await db.prepare(`SELECT id, name, phone, stage, source, interest, notes, created_at, updated_at
    FROM contacts WHERE company_id = ? ORDER BY updated_at DESC LIMIT 50`)
    .bind(company.id).all();
  const events = await db.prepare(`SELECT id, action, status, created_at
    FROM voice_events WHERE company_id = ? ORDER BY created_at DESC LIMIT 50`)
    .bind(company.id).all();

  return json({
    ok: true,
    business: {
      id: company.id,
      name: company.name,
      segment: company.segment,
      agent_name: company.agent_name,
      timezone: company.timezone,
    },
    appointments: appointments.results.map((item) => ({
      ...item,
      customer_phone: maskPhone(item.customer_phone),
    })),
    contacts: contacts.results.map((item) => ({
      ...item,
      phone: maskPhone(item.phone),
    })),
    events: events.results,
  });
}

async function upsertCompany(db, body) {
  const id = text(body.id);
  const name = text(body.name);
  const agentId = text(body.elevenlabs_agent_id);
  if (!id || !name || !agentId) {
    return { ok: false, error: "dados_incompletos", message: "Informe id, nome e elevenlabs_agent_id." };
  }

  const now = nowIso();
  await db.prepare(`INSERT INTO companies
    (id, name, segment, agent_name, elevenlabs_agent_id, timezone, capacity,
     slot_minutes, hours_json, is_demo, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      segment = excluded.segment,
      agent_name = excluded.agent_name,
      elevenlabs_agent_id = excluded.elevenlabs_agent_id,
      timezone = excluded.timezone,
      capacity = excluded.capacity,
      slot_minutes = excluded.slot_minutes,
      hours_json = excluded.hours_json,
      is_demo = excluded.is_demo,
      active = 1,
      updated_at = excluded.updated_at`)
    .bind(
      id,
      name,
      text(body.segment),
      text(body.agent_name) || "Atendente",
      agentId,
      text(body.timezone) || "America/Sao_Paulo",
      Math.max(1, Number(body.capacity) || 1),
      Math.max(5, Number(body.slot_minutes) || 30),
      JSON.stringify(body.hours || {}),
      body.is_demo ? 1 : 0,
      now,
      now,
    )
    .run();

  if (Array.isArray(body.services)) {
    let order = 1;
    for (const service of body.services) {
      const serviceName = text(service.name);
      if (!serviceName) continue;
      await db.prepare(`INSERT INTO services
        (id, company_id, name, normalized_name, duration_minutes, price, active,
         sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(company_id, normalized_name) DO UPDATE SET
          name = excluded.name,
          duration_minutes = excluded.duration_minutes,
          price = excluded.price,
          active = 1,
          sort_order = excluded.sort_order,
          updated_at = excluded.updated_at`)
        .bind(
          `${id}-${normalizeName(serviceName).replace(/[^a-z0-9]+/g, "-")}`,
          id,
          serviceName,
          normalizeName(serviceName),
          Math.max(5, Number(service.duration_minutes) || 60),
          service.price === null || service.price === undefined ? null : Number(service.price),
          order,
          now,
          now,
        )
        .run();
      order += 1;
    }
  }

  return { ok: true, company_id: id, business_name: name, message: "Empresa configurada na agenda e no CRM." };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response("ok", {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "content-type, x-voice-agent-secret",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        },
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/" || path === "/health") {
      return json({ ok: true, service: "agente-voz-agenda-crm", status: "online" });
    }

    if (!env.DB) {
      return json({ ok: false, error: "banco_nao_conectado", message: "O banco D1 ainda não foi conectado ao Worker." }, 500);
    }

    await ensureSchema(env.DB);

    const demoMatch = path.match(/^\/demo\/([^/]+)\/resumo$/);
    if (request.method === "GET" && demoMatch) {
      return demoSummary(env.DB, decodeURIComponent(demoMatch[1]));
    }

    if (request.method !== "POST") {
      return json({ ok: false, error: "metodo_nao_permitido" }, 405);
    }

    const expectedSecret = env.VOICE_AGENT_WEBHOOK_SECRET || "";
    const receivedSecret = request.headers.get("x-voice-agent-secret") || "";
    if (!expectedSecret || receivedSecret !== expectedSecret) {
      return json({ ok: false, error: "nao_autorizado" }, 401);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "json_invalido" }, 400);
    }

    if (path === "/admin/empresas") {
      return json(await upsertCompany(env.DB, body));
    }

    const action = path.split("/").filter(Boolean).pop() || text(body.action);
    const agentId = text(body.agent_id);
    if (!agentId) {
      return json({ ok: false, error: "agent_id_ausente", message: "Não consegui identificar qual empresa está atendendo." }, 400);
    }

    const company = await companyByAgent(env.DB, agentId);
    if (!company) {
      return json({ ok: false, error: "empresa_nao_encontrada", message: "Não encontrei a empresa deste agente." }, 404);
    }

    try {
      let result;
      switch (action) {
        case "consultar_disponibilidade": {
          const date = text(body.date);
          const preferredTime = optionalText(body.preferred_time);
          if (!validDate(date) || (preferredTime && !validTime(preferredTime))) {
            return json({ ok: false, error: "data_ou_horario_invalido" }, 400);
          }
          result = await checkAvailability(env.DB, company, body);
          break;
        }
        case "agendar_atendimento": {
          if (!validDate(text(body.date)) || !validTime(text(body.time))) {
            return json({ ok: false, error: "data_ou_horario_invalido" }, 400);
          }
          result = await bookAppointment(env.DB, company, body);
          break;
        }
        case "remarcar_atendimento": {
          const currentDate = optionalText(body.current_date);
          const currentTime = optionalText(body.current_time);
          if (!validDate(text(body.new_date)) || !validTime(text(body.new_time))
            || (currentDate && !validDate(currentDate))
            || (currentTime && !validTime(currentTime))) {
            return json({ ok: false, error: "data_ou_horario_invalido" }, 400);
          }
          result = await rescheduleAppointment(env.DB, company, body);
          break;
        }
        case "cancelar_atendimento": {
          const date = optionalText(body.date);
          const time = optionalText(body.time);
          if ((date && !validDate(date)) || (time && !validTime(time))) {
            return json({ ok: false, error: "data_ou_horario_invalido" }, 400);
          }
          result = await cancelAppointment(env.DB, company, body);
          break;
        }
        case "registrar_contato_crm":
          result = await registerContact(env.DB, company, body);
          break;
        default:
          return json({ ok: false, error: "acao_desconhecida" }, 404);
      }

      await logEvent(env.DB, company, agentId, action, result.ok ? "ok" : "recusado", body, result);
      return json(result, result.ok ? 200 : 409);
    } catch (error) {
      console.error(error);
      const result = {
        ok: false,
        error: "erro_interno",
        message: "Não consegui acessar a agenda e o CRM agora. Vou registrar para a equipe retornar.",
      };
      await logEvent(env.DB, company, agentId, action, "erro", body, result);
      return json(result, 500);
    }
  },
};
