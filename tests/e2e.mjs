import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";

class Statement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.values) || null;
  }

  async all() {
    return { results: this.db.prepare(this.sql).all(...this.values) };
  }

  async run() {
    const result = this.db.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes || 0) } };
  }
}

class FakeD1 {
  constructor() {
    this.db = new DatabaseSync(":memory:");
  }

  prepare(sql) {
    return new Statement(this.db, sql);
  }

  async batch(statements) {
    const results = [];
    for (const statement of statements) {
      results.push(await statement.run());
    }
    return results;
  }
}

const env = {
  DB: new FakeD1(),
  VOICE_AGENT_WEBHOOK_SECRET: "segredo-de-teste",
};

async function call(path, body, secret = "segredo-de-teste") {
  const response = await worker.fetch(new Request(`https://teste.local${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-voice-agent-secret": secret,
    },
    body: JSON.stringify(body),
  }), env);
  return { status: response.status, body: await response.json() };
}

const lia = "agent_4701m9nrt5bhfrnrfwj7kgarckmt";
const sofia = "agent_3001m9nt92q8f2z98avx3pr5bh9z";

// Próxima segunda-feira, para cair no horário comercial do Studio Aurora.
const date = new Date();
date.setDate(date.getDate() + ((8 - date.getDay()) % 7 || 7));
const localDate = date.toISOString().slice(0, 10);

let result = await call("/consultar_disponibilidade", {
  agent_id: lia,
  service_name: "corte feminino",
  date: localDate,
  preferred_time: "10:00",
});
assert.equal(result.status, 200);
assert.equal(result.body.ok, true);
assert.equal(result.body.preferred_time_available, true);

result = await call("/agendar_atendimento", {
  agent_id: lia,
  customer_name: "Maria Teste",
  phone: "(87) 99999-1111",
  service_name: "Corte feminino",
  date: localDate,
  time: "10:00",
  notes: "Teste automatizado",
});
assert.equal(result.status, 200);
assert.equal(result.body.ok, true);
const appointmentId = result.body.appointment_id;

result = await call("/agendar_atendimento", {
  agent_id: lia,
  customer_name: "Outra Pessoa",
  phone: "(87) 98888-2222",
  service_name: "Escova",
  date: localDate,
  time: "10:30",
});
assert.equal(result.status, 409);
assert.equal(result.body.error, "horario_ocupado");
assert.ok(Array.isArray(result.body.available_times));

result = await call("/remarcar_atendimento", {
  agent_id: lia,
  phone: "87 99999 1111",
  current_date: localDate,
  current_time: "10:00",
  new_date: localDate,
  new_time: "14:00",
  service_name: "Corte feminino",
});
assert.equal(result.status, 200);
assert.equal(result.body.appointment_id, appointmentId);
assert.equal(result.body.time, "14:00");

result = await call("/registrar_contato_crm", {
  agent_id: sofia,
  customer_name: "João Clínica",
  phone: "(87) 97777-3333",
  interest: "Limpeza de pele",
  notes: "Pediu retorno",
  stage: "interessado",
});
assert.equal(result.status, 200);
assert.equal(result.body.business_name, "Clínica Vida Leve");

// O mesmo telefone em outra empresa é outro contato: isolamento por empresa.
result = await call("/registrar_contato_crm", {
  agent_id: lia,
  customer_name: "João Salão",
  phone: "(87) 97777-3333",
  interest: "Escova",
  notes: "Contato do salão",
  stage: "interessado",
});
assert.equal(result.status, 200);
assert.equal(result.body.business_name, "Studio Aurora");

result = await call("/cancelar_atendimento", {
  agent_id: lia,
  phone: "(87) 99999-1111",
  date: localDate,
  time: "14:00",
});
assert.equal(result.status, 200);
assert.equal(result.body.ok, true);

result = await call("/consultar_disponibilidade", {
  agent_id: lia,
  service_name: "Corte feminino",
  date: localDate,
  preferred_time: "14:00",
}, "segredo-errado");
assert.equal(result.status, 401);

const summaryResponse = await worker.fetch(
  new Request(`https://teste.local/demo/${lia}/resumo`),
  env,
);
const summary = await summaryResponse.json();
assert.equal(summaryResponse.status, 200);
assert.equal(summary.business.name, "Studio Aurora");
assert.equal(summary.appointments[0].status, "cancelado");
assert.ok(summary.contacts.length >= 2);
assert.ok(summary.events.length >= 5);

console.log("OK: disponibilidade, agendamento, conflito, remarcação, CRM isolado, cancelamento, segredo e resumo.");
